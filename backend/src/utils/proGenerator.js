/**
 * ProPresenter 7 (.pro) Protobuf Parser & Generator for ServeSync
 * Generates valid ProPresenter 7 presentations directly from ChordPro setlists and songs.
 * Ported from and 100% compatible with propresenterautoimport.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');

const DEFAULT_TEMPLATE_PATH = path.join(__dirname, 'template.pro');

// Cocoa RTF magic byte identifier
const RTF_MAGIC = Buffer.from('{\\rtf1', 'ascii');

// Cocoa RTF header extracted from ProPresenter 7.16 template
// (Arial-BoldMT, fs240 / 120pt, centered white text)
const RTF_HEADER =
  '{\\rtf1\\ansi\\ansicpg1252\\cocoartf2907\n' +
  '\\cocoatextscaling0\\cocoaplatform0{\\fonttbl\\f0\\fswiss\\fcharset0 Arial-BoldMT;}\n' +
  '{\\colortbl;\\red255\\green255\\blue255;\\red255\\green255\\blue255;}\n' +
  '{\\*\\expandedcolortbl;;\\cssrgb\\c100000\\c100000\\c100000;}\n' +
  '\\deftab1680\n' +
  '\\pard\\pardeftab1680\\pardirnatural\\qc\\partightenfactor0\n\n' +
  '\\f0\\b\\fs240 \\cf2 ';

const BLANK_RTF = Buffer.from(RTF_HEADER + '}', 'ascii');

const UUID_BYTES_REGEX = /^\n\$[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

// Section CueGroup color payloads (Protobuf Color message: red=1, green=2, blue=3, alpha=4)
const SECTION_COLORS = {
  verse: Buffer.from('\x15\xef\xee\xee>\x1d\xcd\xccL?%\x00\x00\x80?', 'binary'), // Blue
  chorus: Buffer.from('\r\xcd\xccL?\x1d\x9d\x9c\x9c>%\x00\x00\x80?', 'binary'), // Red / Coral
  pre_chorus: Buffer.from('\r\xcd\xccL?\x1d\x00\x00\x00?%\x00\x00\x80?', 'binary'), // Orange-Gold
  bridge: Buffer.from('\r\xed\xec\xec>\x1d\xcd\xccL?%\x00\x00\x80?', 'binary'), // Amber / Warm Gold
  tag: Buffer.from('\r\x00\x00\x00>\x1d\xcd\xccL?%\x9a\x99\x19?', 'binary'), // Green / Teal
  intro: Buffer.from('\r\x9a\x99\x19?\x1d\x9a\x99\x19?%\x9a\x99\x19?', 'binary'), // Neutral Slate
  outro: Buffer.from('\r\x9a\x99\x19?\x1d\x9a\x99\x19?%\x9a\x99\x19?', 'binary'), // Neutral Slate
};

function newUuid() {
  return crypto.randomUUID().toUpperCase();
}

function parseVarint(buf, pos) {
  let result = 0;
  let shift = 0;
  while (true) {
    if (pos >= buf.length) {
      throw new Error('Truncated varint in protobuf buffer');
    }
    const b = buf[pos++];
    result |= (b & 0x7f) << shift;
    if (!(b & 0x80)) {
      return [result, pos];
    }
    shift += 7;
  }
}

function encodeVarint(value) {
  if (value < 0) {
    throw new Error(`Negative varint unsupported: ${value}`);
  }
  const bytes = [];
  while (true) {
    const toWrite = value & 0x7f;
    value >>>= 7;
    if (value) {
      bytes.push(toWrite | 0x80);
    } else {
      bytes.push(toWrite);
      return Buffer.from(bytes);
    }
  }
}

function decodeFields(buf) {
  let pos = 0;
  const fields = [];
  const n = buf.length;
  while (pos < n) {
    const [tag, nextPos] = parseVarint(buf, pos);
    pos = nextPos;
    const fieldNum = tag >>> 3;
    const wireType = tag & 7;

    let val;
    if (wireType === 0) {
      const [v, p] = parseVarint(buf, pos);
      val = v;
      pos = p;
    } else if (wireType === 1) {
      if (pos + 8 > n) throw new Error('Truncated 64-bit wire field');
      val = buf.subarray(pos, pos + 8);
      pos += 8;
    } else if (wireType === 2) {
      const [len, p] = parseVarint(buf, pos);
      pos = p;
      if (pos + len > n) throw new Error('Truncated length-delimited wire field');
      val = buf.subarray(pos, pos + len);
      pos += len;
    } else if (wireType === 5) {
      if (pos + 4 > n) throw new Error('Truncated 32-bit wire field');
      val = buf.subarray(pos, pos + 4);
      pos += 4;
    } else {
      throw new Error(`Unsupported protobuf wire type: ${wireType}`);
    }
    fields.push([fieldNum, wireType, val]);
  }
  return fields;
}

function encodeFields(fields) {
  const chunks = [];
  for (const [fieldNum, wireType, val] of fields) {
    chunks.push(encodeVarint((fieldNum << 3) | wireType));
    if (wireType === 0) {
      chunks.push(encodeVarint(val));
    } else if (wireType === 1 || wireType === 5) {
      chunks.push(val);
    } else if (wireType === 2) {
      chunks.push(encodeVarint(val.length));
      chunks.push(val);
    } else {
      throw new Error(`Unsupported wire type: ${wireType}`);
    }
  }
  return Buffer.concat(chunks);
}

function encodeUuidMsg(uuidStr) {
  return encodeFields([[1, 2, Buffer.from(uuidStr, 'ascii')]]);
}

/**
 * Escapes plain text into Cocoa RTF with Unicode \uN? support
 */
function escapeRtfText(text) {
  const lines = (text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');

  const encodedLines = [];
  for (const line of lines) {
    let parts = '';
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const code = line.charCodeAt(i);
      if (ch === '\\' || ch === '{' || ch === '}') {
        parts += '\\' + ch;
      } else if (code >= 32 && code <= 126) {
        parts += ch;
      } else {
        // UTF-16 code unit as signed 16-bit \uN?
        const signed = code >= 32768 ? code - 65536 : code;
        parts += `\\u${signed}?`;
      }
    }
    encodedLines.push(parts);
  }
  return encodedLines.join('\\\n') + '\\\n';
}

function buildSlideRtf(text) {
  const body = escapeRtfText((text || '').toUpperCase());
  return Buffer.from(RTF_HEADER + body + '}', 'ascii');
}

function rewriteCueTree(buf, replacementRtf) {
  const fields = decodeFields(buf);
  const updated = [];

  for (const [fn, wt, val] of fields) {
    if (wt === 2 && Buffer.isBuffer(val)) {
      if (val.length === 38 && UUID_BYTES_REGEX.test(val.toString('binary'))) {
        updated.push([fn, wt, encodeUuidMsg(newUuid())]);
      } else if (val.subarray(0, 6).equals(RTF_MAGIC) && replacementRtf !== null) {
        updated.push([fn, wt, replacementRtf]);
      } else if (val.length > 0) {
        try {
          const rewritten = rewriteCueTree(val, replacementRtf);
          updated.push([fn, wt, rewritten]);
        } catch (_) {
          updated.push([fn, wt, val]);
        }
      } else {
        updated.push([fn, wt, val]);
      }
    } else {
      updated.push([fn, wt, val]);
    }
  }
  return encodeFields(updated);
}

function extractDonorCues(templateBytes) {
  const topFields = decodeFields(templateBytes);
  let lyricCue = null;
  let blankCue = null;

  for (const [fn, wt, val] of topFields) {
    if (fn !== 13 || !Buffer.isBuffer(val)) continue;
    if (val.includes(RTF_MAGIC)) {
      if (!lyricCue) {
        // Strip Cue.name (field 2) so slide uses clean numbering
        const cueFields = decodeFields(val).filter(([cfn]) => cfn !== 2);
        lyricCue = encodeFields(cueFields);
      }
    }
  }

  if (!lyricCue) {
    throw new Error('Template .pro file is missing a styled lyric cue');
  }

  blankCue = lyricCue;
  return [topFields, lyricCue, blankCue];
}

function cloneLyricCue(donorCue, slideText) {
  const cueUuid = newUuid();
  const rtfBytes = buildSlideRtf(slideText);
  const fields = decodeFields(donorCue);
  const rebuilt = [];

  for (const [fn, wt, val] of fields) {
    if (fn === 1) {
      rebuilt.push([fn, wt, encodeUuidMsg(cueUuid)]);
    } else if (fn === 2) {
      continue;
    } else if (wt === 2 && Buffer.isBuffer(val)) {
      rebuilt.push([fn, wt, rewriteCueTree(val, rtfBytes)]);
    } else {
      rebuilt.push([fn, wt, val]);
    }
  }
  return [cueUuid, encodeFields(rebuilt)];
}

function cloneBlankCue(blankDonor) {
  const cueUuid = newUuid();
  const fields = decodeFields(blankDonor);
  const rebuilt = [];

  for (const [fn, wt, val] of fields) {
    if (fn === 1) {
      rebuilt.push([fn, wt, encodeUuidMsg(cueUuid)]);
    } else if (fn === 2) {
      continue;
    } else if (wt === 2 && Buffer.isBuffer(val)) {
      rebuilt.push([fn, wt, rewriteCueTree(val, BLANK_RTF)]);
    } else {
      rebuilt.push([fn, wt, val]);
    }
  }
  return [cueUuid, encodeFields(rebuilt)];
}

function colorForGroup(name, groupType = '') {
  const key = (groupType || name).toLowerCase();
  if (key.includes('pre') && key.includes('chorus')) return SECTION_COLORS.pre_chorus;
  if (key.includes('chorus') || key.includes('refrain') || key.includes('korus') || key.includes('பல்லவி'))
    return SECTION_COLORS.chorus;
  if (key.includes('bridge') || key.includes('instrumental') || key.includes('interlude'))
    return SECTION_COLORS.bridge;
  if (
    key.includes('tag') ||
    key.includes('ending') ||
    key.includes('vamp') ||
    key.includes('outro') ||
    key.includes('intro')
  )
    return SECTION_COLORS.tag;
  return SECTION_COLORS.verse;
}

function buildCueGroup(name, cueUuids, groupType = '') {
  const groupFields = [[1, 2, encodeUuidMsg(newUuid())]];
  if (name) {
    groupFields.push([2, 2, Buffer.from(name, 'utf-8')]);
    groupFields.push([3, 2, colorForGroup(name, groupType)]);
    groupFields.push([4, 2, Buffer.alloc(0)]);
    groupFields.push([5, 2, encodeUuidMsg(newUuid())]);
  } else {
    groupFields.push([4, 2, Buffer.alloc(0)]);
  }

  const cueGroupFields = [[1, 2, encodeFields(groupFields)]];
  for (const cid of cueUuids) {
    cueGroupFields.push([2, 2, encodeUuidMsg(cid)]);
  }
  return encodeFields(cueGroupFields);
}

/**
 * Converts ChordPro text into clean formatted slide sections
 * @param {string} chordproText - Song ChordPro content
 * @param {number} linesPerSlide - Default 2 lines per slide
 * @returns {Array<{ name: string, type: string, slides: string[] }>}
 */
function chordproToSections(chordproText, linesPerSlide = 2) {
  const lines = (chordproText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');

  const sections = [];
  let currentSection = { name: 'Verse 1', type: 'verse', lines: [] };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Check ChordPro comment / section directives {c: ...} or {comment: ...} or [Verse 1]
    const mDir = line.match(/^\{(?:\s*c|\s*comment)\s*:\s*(.+?)\s*\}$/i);
    const mBracket = line.match(/^\s*\[([A-Za-z0-9\s_-]+)\]\s*$/);

    if (mDir || mBracket) {
      const secName = (mDir ? mDir[1] : mBracket[1]).trim();
      if (currentSection.lines.length > 0) {
        sections.push(currentSection);
      }
      let secType = 'verse';
      const low = secName.toLowerCase();
      if (low.includes('pre') && low.includes('chorus')) secType = 'pre_chorus';
      else if (low.includes('chorus')) secType = 'chorus';
      else if (low.includes('bridge')) secType = 'bridge';
      else if (low.includes('tag')) secType = 'tag';

      currentSection = { name: secName, type: secType, lines: [] };
      continue;
    }

    // Drop other ChordPro metadata directives like {title: ...}, {key: ...}
    if (line.startsWith('{') && line.endsWith('}')) {
      continue;
    }

    // Strip guitar chord brackets [C], [G/B], [Am7], etc.
    const cleanText = line.replace(/\[[^\]]+\]/g, '').trim();
    if (cleanText) {
      currentSection.lines.push(cleanText);
    }
  }

  if (currentSection.lines.length > 0) {
    sections.push(currentSection);
  }

  // Chunk lines into slides
  const result = [];
  for (const sec of sections) {
    const slides = [];
    for (let i = 0; i < sec.lines.length; i += linesPerSlide) {
      const chunk = sec.lines.slice(i, i + linesPerSlide).join('\n');
      slides.push(chunk);
    }
    if (slides.length > 0) {
      result.push({
        name: sec.name,
        type: sec.type,
        slides,
      });
    }
  }

  return result;
}

/**
 * Builds a single ProPresenter 7 .pro file from sections
 */
function generateProFile(title, sections, options = {}) {
  const { includeBlankEnds = true, templatePath = DEFAULT_TEMPLATE_PATH } = options;
  const templateBytes = fs.readFileSync(templatePath);
  const [topFields, lyricDonor, blankDonor] = extractDonorCues(templateBytes);

  const cueGroupsBytes = [];
  const cuesBytes = [];

  if (includeBlankEnds) {
    const [introUuid, introCue] = cloneBlankCue(blankDonor);
    cuesBytes.push(introCue);
    cueGroupsBytes.push(buildCueGroup('', [introUuid]));
  }

  for (const section of sections) {
    const secName = (section.name || 'Verse').trim() || 'Verse';
    const secType = section.type || '';
    const slides = (section.slides || []).filter((s) => (s || '').trim());
    if (slides.length === 0) continue;

    const secCueUuids = [];
    for (const slideText of slides) {
      const [cid, cbytes] = cloneLyricCue(lyricDonor, slideText);
      secCueUuids.push(cid);
      cuesBytes.push(cbytes);
    }
    cueGroupsBytes.push(buildCueGroup(secName, secCueUuids, secType));
  }

  if (includeBlankEnds) {
    const [outroUuid, outroCue] = cloneBlankCue(blankDonor);
    cuesBytes.push(outroCue);
    cueGroupsBytes.push(buildCueGroup('', [outroUuid]));
  }

  const presUuid = newUuid();
  const outFields = [];
  let insertedGroups = false;

  for (const [fn, wt, val] of topFields) {
    if (fn === 2) {
      outFields.push([2, 2, encodeUuidMsg(presUuid)]);
    } else if (fn === 3) {
      outFields.push([3, 2, Buffer.from(title, 'utf-8')]);
    } else if (fn === 12 || fn === 13) {
      if (!insertedGroups) {
        for (const cg of cueGroupsBytes) {
          outFields.push([12, 2, cg]);
        }
        for (const c of cuesBytes) {
          outFields.push([13, 2, c]);
        }
        insertedGroups = true;
      }
    } else {
      outFields.push([fn, wt, val]);
    }
  }

  if (!insertedGroups) {
    for (const cg of cueGroupsBytes) {
      outFields.push([12, 2, cg]);
    }
    for (const c of cuesBytes) {
      outFields.push([13, 2, c]);
    }
  }

  return encodeFields(outFields);
}

/**
 * Compiles an entire setlist into a single Master ProPresenter 7 presentation (.pro)
 * @param {string} setlistTitle - Name of the setlist
 * @param {Array<{ title: string, artist?: string, content: string }>} songs - Ordered setlist songs
 * @param {object} options - Generation options
 * @returns {Buffer} Raw binary .pro file
 */
function generateMasterSetlistPro(setlistTitle, songs, options = {}) {
  if (typeof setlistTitle === 'object' && setlistTitle !== null) {
    const obj = setlistTitle;
    options = songs || {};
    songs = obj.songs || [];
    setlistTitle = obj.name || obj.title || 'Worship Setlist';
  }
  const { linesPerSlide = 2, templatePath = DEFAULT_TEMPLATE_PATH } = options;
  const templateBytes = fs.readFileSync(templatePath);
  const [topFields, lyricDonor, blankDonor] = extractDonorCues(templateBytes);

  const cueGroupsBytes = [];
  const cuesBytes = [];

  // Opening Blank Slide
  const [introUuid, introCue] = cloneBlankCue(blankDonor);
  cuesBytes.push(introCue);
  cueGroupsBytes.push(buildCueGroup('', [introUuid]));

  const validSongs = (songs || []).filter((s) => s && (s.content || s.title));

  validSongs.forEach((song, songIdx) => {
    const rawTitle = (song.title || `Song ${songIdx + 1}`).trim();
    const sections = chordproToSections(song.content || '', linesPerSlide);

    // If song has no sections, fallback to raw lines
    const activeSections =
      sections.length > 0
        ? sections
        : [{ name: rawTitle, type: 'verse', slides: [(song.content || rawTitle).trim()] }];

    activeSections.forEach((section, secIdx) => {
      // Label sections clearly e.g. "Verse 1" or "[The Joy] Verse 1"
      const prefix = validSongs.length > 1 && secIdx === 0 ? `[${rawTitle}] ` : '';
      const secName = `${prefix}${section.name || `Verse ${secIdx + 1}`}`;
      const secCueUuids = [];

      for (const slideText of section.slides) {
        const [cid, cbytes] = cloneLyricCue(lyricDonor, slideText);
        secCueUuids.push(cid);
        cuesBytes.push(cbytes);
      }
      cueGroupsBytes.push(buildCueGroup(secName, secCueUuids, section.type));
    });

    // Blank Slide Divider between songs (and after each song)
    const [sepUuid, sepCue] = cloneBlankCue(blankDonor);
    cuesBytes.push(sepCue);
    cueGroupsBytes.push(buildCueGroup('', [sepUuid]));
  });

  const presUuid = newUuid();
  const outFields = [];
  let insertedGroups = false;

  for (const [fn, wt, val] of topFields) {
    if (fn === 2) {
      outFields.push([2, 2, encodeUuidMsg(presUuid)]);
    } else if (fn === 3) {
      outFields.push([3, 2, Buffer.from(setlistTitle || 'Worship Setlist', 'utf-8')]);
    } else if (fn === 12 || fn === 13) {
      if (!insertedGroups) {
        for (const cg of cueGroupsBytes) {
          outFields.push([12, 2, cg]);
        }
        for (const c of cuesBytes) {
          outFields.push([13, 2, c]);
        }
        insertedGroups = true;
      }
    } else {
      outFields.push([fn, wt, val]);
    }
  }

  if (!insertedGroups) {
    for (const cg of cueGroupsBytes) {
      outFields.push([12, 2, cg]);
    }
    for (const c of cuesBytes) {
      outFields.push([13, 2, c]);
    }
  }

  return encodeFields(outFields);
}

const PRO_KEY_MAP = {
  Ab: 0,
  'G#': 20,
  A: 1,
  'A#': 2,
  Bb: 3,
  B: 4,
  C: 7,
  'C#': 8,
  Db: 9,
  D: 10,
  'D#': 11,
  Eb: 12,
  E: 13,
  F: 16,
  'F#': 17,
  Gb: 18,
  G: 19,
};

function buildApplicationInfo() {
  const ver = encodeFields([[4, 2, Buffer.from('335544354', 'utf8')]]);
  return encodeFields([
    [1, 0, 1], // PLATFORM_MACOS
    [2, 2, ver],
    [3, 0, 1], // APPLICATION_PROPRESENTER
    [4, 2, ver],
  ]);
}

/**
 * Builds a native ProPresenter 7 Playlist (.proPlaylist) containing individual .pro songs.
 * When imported into ProPresenter, this creates a single Playlist with each song as its own item.
 * @param {string|object} setlistTitle - Name of setlist, or setlist object
 * @param {Array<{ title: string, artist?: string, content: string, key?: string, targetKey?: string }>} songs - Ordered setlist songs
 * @param {object} options - Generation options
 * @returns {Buffer} Raw binary .proPlaylist ZIP archive
 */
function generateProPlaylist(setlistTitle, songs, options = {}) {
  if (typeof setlistTitle === 'object' && setlistTitle !== null) {
    const obj = setlistTitle;
    options = songs || {};
    songs = obj.songs || [];
    setlistTitle = obj.name || obj.title || 'Worship Setlist';
  }

  const { linesPerSlide = 2, templatePath = DEFAULT_TEMPLATE_PATH } = options;
  const zip = new AdmZip();
  const playlistItemsBytes = [];
  const usedFileNames = new Set();

  const validSongs = (songs || []).filter((s) => s && (s.content || s.title));

  validSongs.forEach((song, idx) => {
    const rawTitle = (song.title || `Song ${idx + 1}`).trim();
    let baseFileName = rawTitle.replace(/[/\\?%*:|"<>]/g, '_').trim() || `Song_${idx + 1}`;

    let candidateName = baseFileName;
    let dupIdx = 2;
    while (usedFileNames.has(candidateName.toLowerCase())) {
      candidateName = `${baseFileName} (${dupIdx})`;
      dupIdx++;
    }
    usedFileNames.add(candidateName.toLowerCase());

    const proFileName = `${candidateName}.pro`;

    // 1. Generate standalone .pro file for this song
    const sections = chordproToSections(song.content || rawTitle, linesPerSlide);
    const songProBuffer = generateProFile(rawTitle, sections, {
      includeBlankEnds: true,
      templatePath,
    });
    zip.addFile(proFileName, songProBuffer);

    // 2. Build PlaylistItem.Presentation referencing this song
    const docPathUri = `file:///Library/Application%20Support/RenewedVision/ProPresenter/Songs/${encodeURIComponent(candidateName)}.pro`;
    const urlMsg = encodeFields([
      [1, 2, Buffer.from(docPathUri, 'utf8')],
    ]);

    const rawKey = (song.targetKey || song.key || 'C').trim().replace(/m$/i, '');
    const keyInt = PRO_KEY_MAP[rawKey] !== undefined ? PRO_KEY_MAP[rawKey] : 7;
    const isMinor = (song.targetKey || song.key || '').toLowerCase().includes('m');

    const keyScaleMsg = encodeFields([
      [1, 0, keyInt],
      ...(isMinor ? [[2, 0, 1]] : []),
    ]);

    const presMsg = encodeFields([
      [1, 2, urlMsg],
      [2, 2, encodeUuidMsg(newUuid())],
      [4, 2, keyScaleMsg],
      [5, 2, Buffer.from('normal', 'utf8')],
    ]);

    const itemMsg = encodeFields([
      [1, 2, encodeUuidMsg(newUuid())],
      [2, 2, Buffer.from(rawTitle, 'utf8')],
      [4, 2, presMsg],
    ]);

    playlistItemsBytes.push([1, 2, itemMsg]);
  });

  // User Playlist node
  const actualPlaylistMsg = encodeFields([
    [1, 2, encodeUuidMsg(newUuid())],
    [2, 2, Buffer.from(setlistTitle || 'Worship Setlist', 'utf8')],
    [3, 0, 1], // TYPE_PLAYLIST
    [13, 2, encodeFields(playlistItemsBytes)],
  ]);

  // Root Playlist container named "PLAYLIST"
  const rootPlaylistMsg = encodeFields([
    [1, 2, encodeUuidMsg(newUuid())],
    [2, 2, Buffer.from('PLAYLIST', 'utf8')],
    [3, 0, 1], // TYPE_PLAYLIST
    [12, 2, encodeFields([[1, 2, actualPlaylistMsg]])],
  ]);

  // Top-level PlaylistDocument
  const docMsg = encodeFields([
    [1, 2, buildApplicationInfo()],
    [2, 0, 1], // TYPE_PRESENTATION
    [3, 2, rootPlaylistMsg],
  ]);

  zip.addFile('data', docMsg);

  // Set compression method to 0 (Store) on all entries per ProPresenter 7 spec
  for (const entry of zip.getEntries()) {
    entry.header.method = 0;
  }

  return zip.toBuffer();
}

module.exports = {
  generateProFile,
  generateProPlaylist,
  generateMasterSetlistPro,
  chordproToSections,
  decodeFields,
  encodeFields,
  encodeUuidMsg,
  newUuid,
};
