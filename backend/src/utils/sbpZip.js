const crypto = require('crypto');
const AdmZip = require('adm-zip');

// SongBook Pro numerical key mapping
const SBP_KEY_MAP = {
  0: 'A', 1: 'Bb', 2: 'B', 3: 'C', 4: 'C#', 5: 'D', 6: 'Eb', 7: 'E', 8: 'F', 9: 'F#', 10: 'G', 11: 'Ab',
  12: 'F#m', 13: 'Gm', 14: 'Abm', 15: 'Am', 16: 'Bbm', 17: 'Bm', 18: 'Cm', 19: 'C#m', 20: 'Dm', 21: 'Ebm', 22: 'Em', 23: 'Fm'
};

const KEY_TO_SBP = {
  'A': 0, 'Bb': 1, 'A#': 1, 'B': 2, 'C': 3, 'C#': 4, 'Db': 4, 'D': 5, 'Eb': 6, 'D#': 6, 'E': 7,
  'F': 8, 'F#': 9, 'Gb': 9, 'G': 10, 'Ab': 11, 'G#': 11,
  'F#m': 12, 'Gbm': 12, 'Gm': 13, 'Abm': 14, 'G#m': 14, 'Am': 15, 'Bbm': 16, 'A#m': 16, 'Bm': 17,
  'Cm': 18, 'C#m': 19, 'Dbm': 19, 'Dm': 20, 'Ebm': 21, 'D#m': 21, 'Em': 22, 'Fm': 23
};

const NOTE_TO_PC = {
  'C': 0, 'B#': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'E': 4, 'Fb': 4,
  'E#': 5, 'F': 5, 'F#': 6, 'Gb': 6, 'G': 7, 'G#': 8, 'Ab': 8, 'A': 9, 'A#': 10, 'Bb': 10, 'B': 11, 'Cb': 11
};

const SHARP_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NOTES  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const PC_TO_MAJOR_KEY = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const PC_TO_MINOR_KEY = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'Abm', 'Am', 'Bbm', 'Bm'];
const FLAT_KEYS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm', 'Abm']);

const NON_CHORD_WORDS = new Set([
  'INTRO', 'VERSE', 'CHORUS', 'BRIDGE', 'PRE', 'OUTRO', 'TAG', 'ENDING', 'INSTRUMENTAL',
  'INTERLUDE', 'SOLO', 'VAMP', 'TURNAROUND', 'REFRAIN', 'CODA', 'HOOK', 'MEDLEY', 'REPEAT',
  'COUNT', 'BAR', 'GUITAR', 'PIANO', 'KEYS', 'DRUMS', 'BASS', 'VIOLIN', 'STRINGS', 'BAND',
  'NOTE', 'NOTES', 'CAPO', 'KEY', 'TIME', 'TEMPO', 'BPM', '1ST', '2ND', '3RD', '4TH', '2X', '3X', '4X'
]);

function parseKeyParts(keyStr) {
  if (!keyStr || typeof keyStr !== 'string') return null;
  const clean = keyStr.trim().replace(/^key:\s*/i, '');
  const m = clean.match(/^([A-Ga-g])([b#]?)(m|min|maj)?$/i);
  if (!m) return null;
  const root = m[1].toUpperCase() + (m[2] ? m[2].toLowerCase() : '');
  const pc = NOTE_TO_PC[root];
  if (pc === undefined) return null;
  const isMinor = Boolean(m[3] && m[3].toLowerCase().startsWith('m') && m[3].toLowerCase() !== 'maj');
  return { root, pc, isMinor };
}

function normalizeKey(keyStr) {
  if (typeof keyStr === 'number' && SBP_KEY_MAP[keyStr]) return SBP_KEY_MAP[keyStr];
  const parsed = parseKeyParts(String(keyStr || ''));
  if (!parsed) return 'C';
  return parsed.isMinor ? PC_TO_MINOR_KEY[parsed.pc] : PC_TO_MAJOR_KEY[parsed.pc];
}

function transposeKey(originalKey, semitones = 0) {
  const parsed = parseKeyParts(originalKey);
  if (!parsed) return 'C';
  const shift = Number(semitones) || 0;
  const newPc = ((parsed.pc + shift) % 12 + 12) % 12;
  return parsed.isMinor ? PC_TO_MINOR_KEY[newPc] : PC_TO_MAJOR_KEY[newPc];
}

function getSemitoneDiff(fromKey, toKey) {
  const fromP = parseKeyParts(fromKey);
  const toP = parseKeyParts(toKey);
  if (!fromP || !toP) return 0;
  let diff = (toP.pc - fromP.pc) % 12;
  if (diff > 6) diff -= 12;
  if (diff < -6) diff += 12;
  return diff;
}

function preferFlatsForKey(keyStr) {
  const norm = normalizeKey(keyStr);
  return FLAT_KEYS.has(norm) || String(keyStr || '').includes('b');
}

function transposeSingleChordToken(token, semitones, useFlats = false) {
  if (!token || !semitones) return token;
  const m = token.match(/^(\s*)([A-G][b#]?)(.*)$/);
  if (!m) return token;
  const leading = m[1];
  const root = m[2];
  const modifier = m[3] || '';
  const upperCheck = (root + modifier).trim().toUpperCase();
  if ([...NON_CHORD_WORDS].some((w) => upperCheck.startsWith(w))) return token;

  if (modifier.includes('/')) {
    const slashIdx = modifier.indexOf('/');
    const beforeSlash = modifier.slice(0, slashIdx);
    const afterSlash = modifier.slice(slashIdx + 1);
    if (/^[A-G][b#]?/.test(afterSlash.trim())) {
      return (
        leading +
        transposeSingleChordToken(root + beforeSlash, semitones, useFlats) +
        '/' +
        transposeSingleChordToken(afterSlash, semitones, useFlats)
      );
    }
  }

  const pc = NOTE_TO_PC[root];
  if (pc === undefined) return token;
  const newPc = ((pc + semitones) % 12 + 12) % 12;
  const newRoot = useFlats ? FLAT_NOTES[newPc] : SHARP_NOTES[newPc];
  return leading + newRoot + modifier;
}

function transposeChordProContent(content, semitones, targetKey = 'C') {
  if (!content || !semitones) return content || '';
  const useFlats = preferFlatsForKey(targetKey);
  let out = content.replace(/\[([^\]]+)\]/g, (full, inner) => {
    const trimmed = inner.trim();
    const upper = trimmed.toUpperCase();
    if ([...NON_CHORD_WORDS].some((w) => upper.startsWith(w))) return full;
    if (!/^[A-G][b#]?/.test(trimmed)) return full;
    return '[' + transposeSingleChordToken(inner, semitones, useFlats) + ']';
  });
  if (targetKey) {
    out = out.replace(/\{(?:key|k):\s*[^}]+\}/gi, `{key: ${targetKey}}`);
  }
  return out;
}

function detectKeyFromContent(content) {
  if (!content || typeof content !== 'string') return 'C';

  const dirMatch = content.match(/\{(?:key|k):\s*([A-Ga-g][b#]?(?:m|min|maj)?)\s*\}/i);
  if (dirMatch) {
    const parsedDir = parseKeyParts(dirMatch[1]);
    if (parsedDir) return normalizeKey(dirMatch[1]);
  }

  const playMatch = content.match(/^\s*Play:\s*([A-Ga-g][b#]?m?)\b/im);
  if (playMatch) {
    const parsedPlay = parseKeyParts(playMatch[1]);
    if (parsedPlay) return normalizeKey(playMatch[1]);
  }

  const chords = [];
  const bracketRe = /\[([^\]]+)\]/g;
  let m;
  while ((m = bracketRe.exec(content)) !== null) {
    const inner = m[1].trim();
    const upper = inner.toUpperCase();
    if ([...NON_CHORD_WORDS].some((w) => upper.startsWith(w))) continue;
    const cm = inner.match(/^([A-G][b#]?)(m|min|maj|dim|aug|sus|add|[0-9])?/);
    if (cm) {
      const root = cm[1];
      const rest = inner.slice(root.length);
      const isMinor = /^m(?!aj)/i.test(rest);
      const isDim = /^dim/i.test(rest);
      const pc = NOTE_TO_PC[root];
      if (pc !== undefined && !isDim) {
        chords.push({ root, pc, isMinor });
      }
    }
  }

  if (chords.length === 0) {
    const keyHeaderMatch = content.match(/^\s*Key:\s*([A-Ga-g][b#]?m?)\b/im);
    if (keyHeaderMatch) return normalizeKey(keyHeaderMatch[1]);
    return 'C';
  }

  let bestKey = 'C';
  let bestScore = -Infinity;

  for (let tonic = 0; tonic < 12; tonic++) {
    let majScore = 0;
    for (let i = 0; i < chords.length; i++) {
      const c = chords[i];
      const rel = (c.pc - tonic + 12) % 12;
      const weight = (i === 0 ? 4 : 0) + (i === chords.length - 1 ? 3 : 0) + (i < 6 ? 1.5 : 1);
      if (rel === 0 && !c.isMinor) majScore += 3.5 * weight;
      else if ((rel === 5 || rel === 7) && !c.isMinor) majScore += 2.2 * weight;
      else if ((rel === 2 || rel === 4 || rel === 9) && c.isMinor) majScore += 2.0 * weight;
      else if (rel === 10 && !c.isMinor) majScore += 0.5 * weight;
      else majScore -= 1.5 * weight;
    }
    if (majScore > bestScore) {
      bestScore = majScore;
      bestKey = PC_TO_MAJOR_KEY[tonic];
    }

    let minScore = 0;
    for (let i = 0; i < chords.length; i++) {
      const c = chords[i];
      const rel = (c.pc - tonic + 12) % 12;
      const weight = (i === 0 ? 4.5 : 0) + (i === chords.length - 1 ? 3.5 : 0) + (i < 6 ? 1.5 : 1);
      if (rel === 0 && c.isMinor) minScore += 4.0 * weight;
      else if ((rel === 3 || rel === 8 || rel === 10) && !c.isMinor) minScore += 2.0 * weight;
      else if (rel === 5 && c.isMinor) minScore += 2.2 * weight;
      else if (rel === 7) minScore += 2.2 * weight;
      else if ((rel === 2 || rel === 5) && !c.isMinor) minScore += 0.8 * weight;
      else minScore -= 1.5 * weight;
    }
    if (minScore > bestScore) {
      bestScore = minScore;
      bestKey = PC_TO_MINOR_KEY[tonic];
    }
  }

  return bestKey;
}

/**
 * Creates an authentic SongBook Pro .sbp ZIP Archive (dataFile.txt + dataFile.hash)
 */
function createSbpZipArchive({ songs = [], setlists = [], name = 'Worship_Set' }) {
  const zip = new AdmZip();

  // Convert songs to SongBook Pro schema
  const sbpSongs = songs.map((s, idx) => {
    const rawKey = (s.key || 'C').trim();
    const sbpKeyNum = KEY_TO_SBP[rawKey] !== undefined ? KEY_TO_SBP[rawKey] : 3;

    return {
      Id: parseInt(s.id, 10) || (1000 + idx),
      name: s.title || 'Untitled Song',
      author: s.artist || '',
      Capo: 0,
      content: s.content || '',
      hash: crypto.createHash('md5').update(s.content || s.title || '').digest('hex'),
      key: sbpKeyNum,
      KeyShift: 0,
      subTitle: '',
      type: 1,
      ModifiedDateTime: new Date().toISOString(),
      Deleted: false,
      SyncId: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'),
      timeSig: s.timeSig || '4/4',
      ZoomFactor: 1.0,
      Duration: 0,
      Duration2: 0,
      _displayParams: '{}',
      TempoInt: parseInt(s.tempo, 10) || 100,
      _tags: JSON.stringify(Array.isArray(s.tags) ? s.tags : []),
      Url: '',
      DeepSearch: `${s.title || ''}\n${s.artist || ''}\n`.toLowerCase(),
      Copyright: '',
      NotesText: s.notes || '',
      Zoom: 1.0,
      SectionOrder: '',
      SongNumber: 0,
      HasChildren: 0,
      ParentId: 0,
      vName: null,
      locked: 0,
      LinkedAudio: null,
      Chords: null,
      midiOnLoad: null,
      importSource: null,
      _folders: '[]',
      drawingPathsBackup: null,
    };
  });

  // Convert setlists to SongBook Pro sets schema
  const sbpSets = setlists.map((sl, setIdx) => {
    const setId = parseInt(sl.id, 10) || (2000 + setIdx);
    const rawItems = Array.isArray(sl.songIds) && sl.songIds.length > 0
      ? sl.songIds.map((sid) => ({ songId: sid, key: sl.songKeyOverrides ? sl.songKeyOverrides[sid] : null }))
      : (Array.isArray(sl.songs) ? sl.songs.map((item) => (typeof item === 'object' ? { songId: item.songId || item.id, key: item.key || (sl.songKeyOverrides ? sl.songKeyOverrides[item.songId || item.id] : null) } : { songId: item, key: sl.songKeyOverrides ? sl.songKeyOverrides[item] : null })) : []);

    const contents = rawItems.map((entry, order) => {
      const songId = entry.songId;
      const targetSong = sbpSongs.find((s) => String(s.Id) === String(songId)) || sbpSongs[order];
      const baseKeyStr = targetSong ? (SBP_KEY_MAP[targetSong.key] || 'C') : 'C';
      const overrideKey = entry.key || (sl.songKeyOverrides ? sl.songKeyOverrides[songId] : null);
      let keyOfSet = 0;
      if (overrideKey) {
        const baseParts = parseKeyParts(baseKeyStr);
        const overParts = parseKeyParts(overrideKey);
        if (baseParts && overParts) {
          keyOfSet = ((overParts.pc - baseParts.pc) % 12 + 12) % 12;
        }
      }

      return {
        Id: 5000 + order,
        Order: order,
        Capo: 0,
        SetId: setId,
        SongId: targetSong ? targetSong.Id : (parseInt(songId, 10) || 1000 + order),
        keyOfset: keyOfSet,
        ModifiedDateTime: new Date().toISOString(),
        Deleted: 0,
        SyncId: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'),
        NotesText: null,
        SectionOrder: '',
        ItemType: 1,
        Content: '',
        drawingPathsBackup: null,
      };
    });

    return {
      details: {
        Id: setId,
        name: sl.name || name || 'Worship Set',
        date: sl.date || new Date().toISOString(),
        ModifiedDateTime: new Date().toISOString(),
        Deleted: 0,
        SyncId: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'),
        pinned: 0,
      },
      contents,
    };
  });

  const payloadObj = {
    songs: sbpSongs,
    sets: sbpSets,
    folders: [],
  };

  const jsonString = JSON.stringify(payloadObj);
  const dataFileContent = `1.0\n${jsonString}`;
  const dataFileHash = crypto.createHash('md5').update(dataFileContent).digest('hex');

  // Add files to ZIP
  zip.addFile('dataFile.txt', Buffer.from(dataFileContent, 'utf8'));
  zip.addFile('dataFile.hash', Buffer.from(dataFileHash, 'utf8'));

  return zip.toBuffer();
}

/**
 * Universal Parser for incoming .sbp (ZIP), SQLite, JSON, or ChordPro buffer/base64
 */
function parseSbpBuffer(input, fallbackName = 'Imported_Setlist') {
  if (!input) {
    throw new Error('Empty file buffer provided');
  }

  let buffer = input;
  if (typeof input === 'string') {
    let trimmed = input.trim();
    if (trimmed.startsWith('data:')) {
      const commaIdx = trimmed.indexOf(',');
      if (commaIdx !== -1) {
        trimmed = trimmed.slice(commaIdx + 1).trim();
      }
    }
    if (trimmed.startsWith('{') || trimmed.startsWith('[') || /^1\.0\r?\n\s*\{/.test(trimmed)) {
      buffer = Buffer.from(trimmed, 'utf8');
    } else {
      const b64Buf = Buffer.from(trimmed, 'base64');
      if (b64Buf.length > 4 && ((b64Buf[0] === 0x50 && b64Buf[1] === 0x4B) || b64Buf.toString('utf8', 0, 15) === 'SQLite format 3')) {
        buffer = b64Buf;
      } else {
        const decodedText = b64Buf.toString('utf8').trim();
        if (decodedText.startsWith('{') || decodedText.startsWith('[') || /^1\.0\r?\n\s*\{/.test(decodedText) || decodedText.includes('{title:') || decodedText.includes('{c:')) {
          buffer = b64Buf;
        } else {
          buffer = Buffer.from(trimmed, 'utf8');
        }
      }
    }
  }

  if (!buffer || buffer.length === 0) {
    throw new Error('Empty file buffer provided');
  }

  // 1. Check if ZIP Archive (SongBook Pro format)
  if (buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4B) {
    try {
      const zip = new AdmZip(buffer);
      const zipEntries = zip.getEntries();
      const dataEntry = zipEntries.find((e) => !e.isDirectory && (e.entryName.toLowerCase() === 'datafile.txt' || e.entryName.toLowerCase().endsWith('/datafile.txt')));

      if (dataEntry) {
        let text = dataEntry.getData().toString('utf8');
        const vMatch = text.match(/^(\d+\.\d+)\r?\n([\s\S]+)$/);
        if (vMatch) {
          text = vMatch[2];
        }
        const json = JSON.parse(text);
        return formatParsedResult(json, fallbackName);
      }

      const jsonEntry = zipEntries.find((e) => !e.isDirectory && e.entryName.toLowerCase().endsWith('.json'));
      if (jsonEntry) {
        const json = JSON.parse(jsonEntry.getData().toString('utf8'));
        return formatParsedResult(json, fallbackName);
      }
    } catch (err) {
      console.warn('[sbpZip] Failed to parse as ZIP archive:', err.message);
    }
  }

  // 2. Check if JSON string (with optional 1.0 version header)
  try {
    let text = buffer.toString('utf8').trim();
    const vMatch = text.match(/^(\d+\.\d+)\r?\n([\s\S]+)$/);
    if (vMatch) {
      text = vMatch[2].trim();
    }
    if (text.startsWith('{') || text.startsWith('[')) {
      const json = JSON.parse(text);
      return formatParsedResult(json, fallbackName);
    }
  } catch (err) {
    // Not valid JSON
  }

  // 3. ChordPro Plain Text Fallback
  const textContent = buffer.toString('utf8');
  return parseChordProPlainText(textContent, fallbackName);
}

function formatParsedResult(data, fallbackName) {
  const songs = [];
  const songBaseKeyMap = new Map();
  const songEffectiveKeyMap = new Map();
  const rawSongs = Array.isArray(data.songs) ? data.songs : [];

  for (const s of rawSongs) {
    const rawContent = s.content || s.lyrics || '';
    let baseKey = '';

    if (typeof s.key === 'number' && SBP_KEY_MAP[s.key] !== undefined) {
      baseKey = SBP_KEY_MAP[s.key];
    } else if (typeof s.key === 'string' && s.key.trim() !== '') {
      const numKey = Number(s.key.trim());
      if (!Number.isNaN(numKey) && SBP_KEY_MAP[numKey] !== undefined) {
        baseKey = SBP_KEY_MAP[numKey];
      } else {
        baseKey = normalizeKey(s.key.trim());
      }
    }

    if (!baseKey) {
      baseKey = detectKeyFromContent(rawContent);
    }

    const keyShift = Number(s.KeyShift ?? s.keyShift ?? 0) || 0;
    const effectiveKey = keyShift !== 0 ? transposeKey(baseKey, keyShift) : baseKey;
    const finalContent = keyShift !== 0 ? transposeChordProContent(rawContent, keyShift, effectiveKey) : rawContent;

    let tags = [];
    if (s._tags) {
      try {
        tags = JSON.parse(s._tags);
      } catch (e) {
        tags = String(s._tags).split(',').map((t) => t.trim()).filter(Boolean);
      }
    } else if (Array.isArray(s.tags)) {
      tags = s.tags;
    }

    const sid = String(s.Id ?? s.id ?? crypto.randomBytes(6).toString('hex'));
    songBaseKeyMap.set(sid, baseKey);
    songEffectiveKeyMap.set(sid, effectiveKey);

    songs.push({
      id: sid,
      title: (s.name || s.title || 'Untitled Song').trim(),
      artist: (s.author || s.artist || '').trim(),
      key: effectiveKey,
      originalKey: baseKey,
      keyShift,
      tempo: parseInt(s.TempoInt || s.tempo || s.bpm, 10) || 100,
      tags,
      content: finalContent,
    });
  }

  const setlists = [];
  const rawSets = Array.isArray(data.sets) ? data.sets : (Array.isArray(data.setlists) ? data.setlists : []);

  for (const setItem of rawSets) {
    let slName = '';
    let slId = '';
    let slSongIds = [];
    let slOverrides = {};

    if (setItem.details) {
      slName = setItem.details.name || fallbackName;
      slId = String(setItem.details.Id ?? setItem.details.id ?? crypto.randomBytes(6).toString('hex'));
      const contents = Array.isArray(setItem.contents) ? setItem.contents : [];
      contents.sort((a, b) => (a.Order ?? 0) - (b.Order ?? 0));
      for (const item of contents) {
        const rawSid = item.SongId ?? item.songId ?? item.Id;
        if (rawSid === undefined || rawSid === null) continue;
        const sid = String(rawSid);
        slSongIds.push(sid);

        const baseKey = songBaseKeyMap.get(sid) || 'C';
        const rawOffset = item.keyOfset ?? item.keyOffset;
        if (typeof item.key === 'string' && item.key.trim()) {
          slOverrides[sid] = normalizeKey(item.key.trim());
        } else if (rawOffset !== undefined && rawOffset !== null && !Number.isNaN(Number(rawOffset))) {
          slOverrides[sid] = transposeKey(baseKey, Number(rawOffset));
        } else if (songEffectiveKeyMap.has(sid)) {
          slOverrides[sid] = songEffectiveKeyMap.get(sid);
        }
      }
    } else if (setItem.name || setItem.title) {
      slName = setItem.name || setItem.title;
      slId = String(setItem.id ?? setItem.Id ?? crypto.randomBytes(6).toString('hex'));
      const rawList = setItem.songIds || setItem.songs || [];
      if (setItem.songKeyOverrides && typeof setItem.songKeyOverrides === 'object') {
        for (const [k, v] of Object.entries(setItem.songKeyOverrides)) {
          slOverrides[String(k)] = normalizeKey(v);
        }
      }
      for (const entry of rawList) {
        if (typeof entry === 'object' && entry !== null) {
          const sid = String(entry.songId ?? entry.id ?? '');
          if (sid) {
            slSongIds.push(sid);
            if (entry.key) slOverrides[sid] = normalizeKey(entry.key);
          }
        } else {
          const sid = String(entry);
          slSongIds.push(sid);
        }
      }
    }

    if (slName) {
      setlists.push({
        id: slId,
        name: slName.trim(),
        songIds: slSongIds,
        songKeyOverrides: slOverrides,
      });
    }
  }

  // If there are songs but no setlist, create a default setlist containing all songs
  if (setlists.length === 0 && songs.length > 0) {
    const defaultOverrides = {};
    for (const s of songs) {
      if (s.key) defaultOverrides[s.id] = s.key;
    }
    setlists.push({
      id: crypto.randomBytes(6).toString('hex'),
      name: fallbackName,
      songIds: songs.map((s) => s.id),
      songKeyOverrides: defaultOverrides,
      synthesizedSetlist: true,
    });
  }

  return {
    format: 'songbook-pro-zip',
    name: setlists.length > 0 ? setlists[0].name : fallbackName,
    songs,
    setlists,
  };
}

function parseChordProPlainText(text, fallbackName) {
  const lines = text.split('\n');
  let title = '';
  let artist = '';
  let key = '';
  let tempo = 100;

  for (const line of lines) {
    const t = line.match(/^\{(?:title|t):\s*(.+?)\}/i);
    if (t && !title) title = t[1].trim();
    const a = line.match(/^\{(?:artist|a|subtitle|st):\s*(.+?)\}/i);
    if (a && !artist) artist = a[1].trim();
    const k = line.match(/^\{(?:key|k):\s*(.+?)\}/i);
    if (k && !key) key = k[1].trim();
    const b = line.match(/^\{(?:tempo|bpm):\s*(\d+)\}/i);
    if (b) tempo = parseInt(b[1], 10) || 100;
  }

  const finalKey = key ? normalizeKey(key) : detectKeyFromContent(text);
  const songId = crypto.randomBytes(6).toString('hex');
  const song = {
    id: songId,
    title: title || fallbackName,
    artist: artist || '',
    key: finalKey,
    tempo: tempo || 100,
    tags: [],
    content: text,
  };

  return {
    format: 'chordpro-text',
    name: fallbackName,
    songs: [song],
    setlists: [
      {
        id: crypto.randomBytes(6).toString('hex'),
        name: fallbackName,
        songIds: [songId],
        songKeyOverrides: { [songId]: finalKey },
        synthesizedSetlist: true,
      },
    ],
  };
}

function keyToSbpNumber(key) {
  const clean = (key || 'C').trim();
  return KEY_TO_SBP[clean] !== undefined ? KEY_TO_SBP[clean] : 3;
}

function sbpNumberToKey(num) {
  return SBP_KEY_MAP[num] || 'C';
}

module.exports = {
  createSbpZipArchive,
  parseSbpBuffer,
  keyToSbpNumber,
  sbpNumberToKey,
  normalizeKey,
  transposeKey,
  getSemitoneDiff,
  transposeSingleChordToken,
  transposeChordProContent,
  detectKeyFromContent,
  preferFlatsForKey,
  SBP_KEY_MAP,
  KEY_TO_SBP,
};
