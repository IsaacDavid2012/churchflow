const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const db = require('../config/db');
const songbookService = require('../services/songbookService');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { createSbpZipArchive, parseSbpBuffer } = require('../utils/sbpZip');
const { buildPrintableBookletHtml } = require('../utils/chordProHtml');
const {
  generateMasterSetlistPro,
  generateProPlaylist,
  generateProFile,
  chordproToSections,
} = require('../utils/proGenerator');
const { searchYouTube } = require('../services/youtubeSearchService');
const propresenterWifiService = require('../services/propresenterWifiService');
const { ROLES, normalizeRole, hasRole } = require('../../../shared/roles');

const uploadsDir = path.join(__dirname, '../../public/uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// GET /api/songbook/status — Gateway Health Check (Public or Auth)
router.get('/status', async (req, res, next) => {
  try {
    const health = await songbookService.checkHealth();
    res.json(health);
  } catch (err) {
    next(err);
  }
});

// All following routes require ChurchFlow authentication (Volunteers, Musicians, Leaders, Admins)
router.use(authMiddleware);

// GET /api/songbook/me — Get authenticated user's SongBook identity, personal song count, teams
router.get('/me', async (req, res, next) => {
  try {
    const profile = await songbookService.getMyProfile(req.user);
    res.json(profile);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/songs — Search & filter across personal, team, or all songs
router.get('/songs', async (req, res, next) => {
  try {
    const { search, key, tag, limit, offset, scope } = req.query;
    const result = await songbookService.getSongs(req.user, {
      search: search || '',
      key: key || '',
      tag: tag || '',
      limit: limit ? parseInt(limit, 10) : 1000,
      offset: offset ? parseInt(offset, 10) : 0,
      scope: scope || 'user',
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/songs/:id — Single song with full ChordPro content
router.get('/songs/:id', async (req, res, next) => {
  try {
    const song = await songbookService.getSongById(req.user, req.params.id);
    res.json(song);
  } catch (err) {
    next(err);
  }
});

// POST /api/songbook/songs — Add new or update song in personal or team library
router.post('/songs', async (req, res, next) => {
  try {
    const saved = await songbookService.saveSong(req.user, req.body);
    res.status(201).json(saved);
  } catch (err) {
    next(err);
  }
});

// PUT /api/songbook/songs/:id — Edit song
router.put('/songs/:id', async (req, res, next) => {
  try {
    const saved = await songbookService.saveSong(req.user, { ...req.body, id: req.params.id });
    res.json(saved);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/songbook/songs/:id — Delete song
router.delete('/songs/:id', async (req, res, next) => {
  try {
    const result = await songbookService.deleteSong(req.user, req.params.id);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/songbook/songs/:id/copy — Copy song between personal and team
router.post('/songs/:id/copy', async (req, res, next) => {
  try {
    const copied = await songbookService.copySong(req.user, req.params.id, req.body || {});
    res.json(copied);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/songs/:id/history — Get play history for a song
router.get('/songs/:id/history', async (req, res, next) => {
  try {
    const history = await songbookService.getSongHistory(req.user, req.params.id);
    res.json(history);
  } catch (err) {
    next(err);
  }
});

// POST /api/songbook/songs/:id/history — Log a manual play / "Mark Sung Today"
router.post('/songs/:id/history', async (req, res, next) => {
  try {
    const result = await songbookService.addSongHistory(req.user, req.params.id, req.body);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// PUT /api/songbook/songs/:id/youtube-url — Save original song YouTube reference link
router.put('/songs/:id/youtube-url', async (req, res, next) => {
  try {
    const { youtubeUrl } = req.body || {};
    const result = await songbookService.updateSongYoutubeUrl(req.user, req.params.id, youtubeUrl);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/songs/:id/youtube-search — Search YouTube for song matches
router.get('/songs/:id/youtube-search', async (req, res, next) => {
  try {
    const song = await songbookService.getSongById(req.user, req.params.id);
    const query = req.query.query || `${song.title || ''} ${song.artist || ''}`.trim();

    const profileRes = await db.query('SELECT youtube_api_key FROM church_profile LIMIT 1');
    const apiKey = profileRes.rows[0]?.youtube_api_key || null;

    const results = await searchYouTube(query, apiKey);
    res.json({
      query,
      songId: song.id,
      currentYoutubeUrl: song.youtubeUrl || '',
      results,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/propresenter/config — Get ProPresenter Wi-Fi settings
router.get('/propresenter/config', async (req, res, next) => {
  try {
    const profileRes = await db.query(`
      SELECT propresenter_host, propresenter_port, propresenter_bridge_port, propresenter_mode, propresenter_target_os, propresenter_token
      FROM church_profile LIMIT 1
    `);
    const cfg = profileRes.rows[0] || {
      propresenter_host: '192.168.1.50',
      propresenter_port: 1025,
      propresenter_bridge_port: 5055,
      propresenter_mode: 'auto',
      propresenter_target_os: 'mac',
      propresenter_token: '',
    };
    res.json(cfg);
  } catch (err) {
    next(err);
  }
});

// POST /api/songbook/propresenter/config — Update ProPresenter Wi-Fi settings
router.post('/propresenter/config', async (req, res, next) => {
  try {
    const {
      propresenter_host = '192.168.1.50',
      propresenter_port = 1025,
      propresenter_bridge_port = 5055,
      propresenter_mode = 'auto',
      propresenter_target_os = 'mac',
      propresenter_token = '',
    } = req.body || {};

    await db.query(`
      UPDATE church_profile SET
        propresenter_host = $1,
        propresenter_port = $2,
        propresenter_bridge_port = $3,
        propresenter_mode = $4,
        propresenter_target_os = $5,
        propresenter_token = $6,
        updated_at = NOW()
    `, [propresenter_host, propresenter_port, propresenter_bridge_port, propresenter_mode, propresenter_target_os, propresenter_token]);

    res.json({ ok: true, message: 'ProPresenter Wi-Fi configuration saved' });
  } catch (err) {
    next(err);
  }
});

// POST /api/songbook/propresenter/test — Test connectivity to booth ProPresenter
router.post('/propresenter/test', async (req, res, next) => {
  try {
    const {
      host = '192.168.1.50',
      port = 1025,
      bridgePort = 5055,
      token = null,
    } = req.body || {};

    const testRes = await propresenterWifiService.testConnection({
      host,
      port: parseInt(port, 10) || 1025,
      bridgePort: parseInt(bridgePort, 10) || 5055,
      token,
    });
    res.json(testRes);
  } catch (err) {
    next(err);
  }
});

// ALL /api/songbook/propresenter/discover — Scan local Wi-Fi for open ProPresenter instances & Companion Bridges
router.all('/propresenter/discover', async (req, res, next) => {
  try {
    const subnet = req.query?.subnet || req.body?.subnet || null;
    const timeoutMs = parseInt(req.query?.timeout || req.body?.timeout || '1200', 10);
    const result = await propresenterWifiService.discoverDevices({ subnet, timeoutMs });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/songbook/setlists/:id/push-propresenter — Direct push setlist to ProPresenter via Wi-Fi
router.post('/setlists/:id/push-propresenter', async (req, res, next) => {
  try {
    const setlist = await songbookService.getSetlistById(req.user, req.params.id);
    if (!setlist) {
      return res.status(404).json({ error: 'Setlist not found' });
    }

    const profileRes = await db.query(`
      SELECT propresenter_host, propresenter_port, propresenter_bridge_port, propresenter_mode, propresenter_target_os, propresenter_token
      FROM church_profile LIMIT 1
    `);
    const cfg = profileRes.rows[0] || {};

    const host = req.body?.host || cfg.propresenter_host || '192.168.1.50';
    const port = parseInt(req.body?.port || cfg.propresenter_port || 1025, 10);
    const bridgePort = parseInt(req.body?.bridgePort || cfg.propresenter_bridge_port || 5055, 10);
    const mode = req.body?.mode || cfg.propresenter_mode || 'auto';
    const targetOs = req.body?.targetOs || cfg.propresenter_target_os || 'mac';
    const token = req.body?.token !== undefined ? req.body.token : (cfg.propresenter_token || null);

    const result = await propresenterWifiService.pushSetlist({
      setlist,
      host,
      port,
      bridgePort,
      mode,
      targetOs,
      token,
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/setlists — List setlists
router.get('/setlists', async (req, res, next) => {
  try {
    const setlists = await songbookService.getSetlists(req.user, { scope: req.query.scope || 'all' });
    res.json(setlists);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/setlists/:id — Single setlist with ordered songs
router.get('/setlists/:id', async (req, res, next) => {
  try {
    const setlist = await songbookService.getSetlistById(req.user, req.params.id);
    res.json(setlist);
  } catch (err) {
    next(err);
  }
});

// POST /api/songbook/setlists — Create or update setlist (upsert)
router.post('/setlists', async (req, res, next) => {
  try {
    const saved = await songbookService.saveSetlist(req.user, req.body);
    res.status(201).json(saved);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/songbook/setlists/:id — Delete setlist
router.delete('/setlists/:id', async (req, res, next) => {
  try {
    const result = await songbookService.deleteSetlist(req.user, req.params.id);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// --- Backup & Universal Import / Export ---

// POST /api/songbook/backup/parse — Universal parser for .sbp, .sbpbackup, ChordPro, text
router.post('/backup/parse', async (req, res, next) => {
  try {
    const { fileBase64, data, fileName = 'Imported_Setlist.sbp' } = req.body || {};
    const rawBase64 = fileBase64 || (typeof data === 'string' && data.length > 50 ? data : null);
    const inputBase64 = typeof rawBase64 === 'string' ? rawBase64.replace(/^data:[^;]+;base64,/, '').trim() : null;

    if (inputBase64) {
      try {
        const buf = Buffer.from(inputBase64, 'base64');
        const parsed = parseSbpBuffer(buf, fileName);
        if (parsed && (parsed.songs?.length > 0 || parsed.setlists?.length > 0)) {
          return res.json(parsed);
        }
      } catch (e) {
        console.warn('[Songbook] Local buffer parse fallback:', e.message);
      }
    }

    const parsed = await songbookService.parseBackup(req.user, req.body);
    res.json(parsed);
  } catch (err) {
    next(err);
  }
});

// POST /api/songbook/backup/preview — Dry-run preview of import before committing
router.post('/backup/preview', async (req, res, next) => {
  try {
    const preview = await songbookService.previewBackup(req.user, req.body);
    res.json(preview);
  } catch (err) {
    next(err);
  }
});

// POST /api/songbook/backup/import — Commit import into personal or team library
router.post('/backup/import', async (req, res, next) => {
  try {
    const result = await songbookService.importBackup(req.user, req.body);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/setlists/:id/export/propresenter — Export a setlist as a native ProPresenter 7 Playlist (.proPlaylist)
router.get(['/setlists/:id/export/propresenter', '/setlists/:id/export/proplaylist'], async (req, res, next) => {
  try {
    const setlist = await songbookService.getSetlistById(req.user, req.params.id);
    if (!setlist) {
      return res.status(404).json({ error: 'Setlist not found' });
    }

    const songs = Array.isArray(setlist.songs) ? setlist.songs : [];
    const asSinglePresentation = req.query.format === 'presentation' || req.query.type === 'single';

    const proBuffer = asSinglePresentation
      ? generateMasterSetlistPro(setlist.name || 'Worship_Set', songs, { linesPerSlide: 2 })
      : generateProPlaylist(setlist.name || 'Worship_Set', songs, { linesPerSlide: 2 });

    const ext = asSinglePresentation ? 'pro' : 'proPlaylist';
    const cleanFilename = `${(setlist.name || 'Worship_Set').replace(/[/\\?%*:|"<>]/g, '_')}.${ext}`;
    res.setHeader('Content-Disposition', `attachment; filename="${cleanFilename}"`);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', proBuffer.length);
    res.end(proBuffer);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/songs/:id/export/propresenter — Export a single song as ProPresenter 7 (.pro) presentation
router.get('/songs/:id/export/propresenter', async (req, res, next) => {
  try {
    const song = await songbookService.getSongById(req.user, req.params.id);
    if (!song) {
      return res.status(404).json({ error: 'Song not found' });
    }

    const sections = chordproToSections(song.content || '', 2);
    const title = song.artist ? `${song.title} - ${song.artist}` : (song.title || 'Untitled Song');
    const proBuffer = generateProFile(title, sections, { includeBlankEnds: true });

    const cleanFilename = `${(song.title || 'Song').replace(/[/\\?%*:|"<>]/g, '_')}.pro`;
    res.setHeader('Content-Disposition', `attachment; filename="${cleanFilename}"`);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', proBuffer.length);
    res.end(proBuffer);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/setlists/:id/export/sbp — Export a setlist as genuine .sbp ZIP Archive
router.get('/setlists/:id/export/sbp', async (req, res, next) => {
  try {
    const setlist = await songbookService.getSetlistById(req.user, req.params.id);
    if (!setlist) {
      return res.status(404).json({ error: 'Setlist not found' });
    }

    const songs = Array.isArray(setlist.songs) ? setlist.songs : [];
    const zipBuffer = createSbpZipArchive({
      songs,
      setlists: [setlist],
      name: setlist.name || 'Worship_Set',
    });

    const cleanFilename = `${(setlist.name || 'Worship_Set').replace(/[^a-zA-Z0-9_-]/g, '_')}.sbp`;
    res.setHeader('Content-Disposition', `attachment; filename="${cleanFilename}"`);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', zipBuffer.length);
    res.end(zipBuffer);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/songs/:id/export/sbp — Export a single song as genuine .sbp ZIP Archive
router.get('/songs/:id/export/sbp', async (req, res, next) => {
  try {
    const song = await songbookService.getSongById(req.user, req.params.id);
    if (!song) {
      return res.status(404).json({ error: 'Song not found' });
    }

    const zipBuffer = createSbpZipArchive({
      songs: [song],
      setlists: [],
      name: song.title || 'Song',
    });

    const cleanFilename = `${(song.title || 'Song').replace(/[^a-zA-Z0-9_-]/g, '_')}.sbp`;
    res.setHeader('Content-Disposition', `attachment; filename="${cleanFilename}"`);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', zipBuffer.length);
    res.end(zipBuffer);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/setlists/:id/export/pdf — Export setlist as printable HTML / PDF
router.get('/setlists/:id/export/pdf', async (req, res, next) => {
  try {
    const setlist = await songbookService.getSetlistById(req.user, req.params.id);
    if (!setlist) {
      return res.status(404).json({ error: 'Setlist not found' });
    }

    const songs = Array.isArray(setlist.songs) ? setlist.songs : [];
    const html = buildPrintableBookletHtml({
      title: setlist.name || 'Worship Setlist',
      date: new Date().toLocaleDateString('en-MY', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }),
      songs,
      songKeyOverrides: setlist.songKeyOverrides || {},
    });

    if (req.query.format === 'html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(html);
    }

    res.json({
      title: setlist.name || 'Worship Setlist',
      songCount: songs.length,
      html,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/songs/:id/export/pdf — Export single song as printable HTML / PDF
router.get('/songs/:id/export/pdf', async (req, res, next) => {
  try {
    const song = await songbookService.getSongById(req.user, req.params.id);
    if (!song) {
      return res.status(404).json({ error: 'Song not found' });
    }

    const html = buildPrintableBookletHtml({
      title: song.title || 'Chord Chart',
      date: '',
      songs: [song],
    });

    if (req.query.format === 'html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(html);
    }

    res.json({
      title: song.title || 'Chord Chart',
      songCount: 1,
      html,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/backup/export — Download personal or team library as .sbp file
router.get('/backup/export', async (req, res, next) => {
  try {
    const exportData = await songbookService.exportBackup(req.user, req.query);
    const cleanFilename = `${(exportData.ownerName || 'SongBook').replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}.sbp`;
    res.setHeader('Content-Disposition', `attachment; filename="${cleanFilename}"`);
    res.setHeader('Content-Type', 'application/json');
    res.json(exportData);
  } catch (err) {
    next(err);
  }
});

// --- Online Search & 1-Click Import ---

// GET /api/songbook/online/search — Search UltimateGuitar & WorshipTogether
router.get('/online/search', async (req, res, next) => {
  try {
    const results = await songbookService.searchOnline(req.user, {
      query: req.query.q || req.query.query || '',
      site: req.query.site || 'all',
      instrument: req.query.instrument || 'all',
    });
    res.json(results);
  } catch (err) {
    next(err);
  }
});

// GET /api/songbook/online/fetch — Fetch online chord sheet
router.get('/online/fetch', async (req, res, next) => {
  try {
    const fetched = await songbookService.fetchOnlineSong(req.user, {
      url: req.query.url,
      site: req.query.site,
    });
    res.json(fetched);
  } catch (err) {
    next(err);
  }
});

// POST /api/songbook/online/import — 1-Click import from online source directly into library
router.post('/online/import', async (req, res, next) => {
  try {
    const imported = await songbookService.importOnlineSong(req.user, req.body);
    res.status(201).json(imported);
  } catch (err) {
    next(err);
  }
});

// POST /api/songbook/share-to-ministry — Export .sbp or PDF directly into Ministry Hub or Chat
router.post('/share-to-ministry', async (req, res, next) => {
  try {
    const {
      targetType, // 'ministry_chat' | 'ministry_announcement' | 'general_chat' | 'general_announcement'
      ministryId,
      format = 'sbp', // 'sbp' | 'pdf'
      setlistId,
      songId,
      message = '',
      title = '',
    } = req.body;

    if (!targetType) {
      return res.status(400).json({ error: 'Target type is required (ministry_chat, ministry_announcement, general_chat, general_announcement)' });
    }

    if (['ministry_chat', 'ministry_announcement'].includes(targetType) && !ministryId) {
      return res.status(400).json({ error: 'ministryId is required for ministry target' });
    }

    let songs = [];
    let setlist = null;
    let song = null;
    let baseTitle = 'Worship_Item';

    if (setlistId) {
      setlist = await songbookService.getSetlistById(req.user, setlistId);
      if (!setlist) return res.status(404).json({ error: 'Setlist not found' });
      songs = Array.isArray(setlist.songs) ? setlist.songs : [];
      baseTitle = setlist.name || 'Worship_Setlist';
    } else if (songId) {
      song = await songbookService.getSongById(req.user, songId);
      if (!song) return res.status(404).json({ error: 'Song not found' });
      songs = [song];
      baseTitle = song.title || 'Song';
    } else {
      return res.status(400).json({ error: 'Either setlistId or songId is required' });
    }

    const cleanBaseName = baseTitle.replace(/[^a-zA-Z0-9_-]/g, '_');
    let mediaUrl = '';
    let mediaType = '';
    let mediaName = '';
    let mediaSize = 0;

    if (format === 'pdf') {
      const bookletHtml = buildPrintableBookletHtml({
        title: baseTitle,
        date: new Date().toLocaleDateString('en-MY', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }),
        songs,
        songKeyOverrides: setlist ? (setlist.songKeyOverrides || {}) : {},
      });
      const diskFileName = `${uuidv4()}-${cleanBaseName}.html`;
      const targetPath = path.join(uploadsDir, diskFileName);
      await fs.promises.writeFile(targetPath, Buffer.from(bookletHtml, 'utf8'));

      mediaUrl = `/uploads/${diskFileName}`;
      mediaType = 'pdf';
      mediaName = `${baseTitle} - Lead Sheet.pdf`;
      mediaSize = Buffer.byteLength(bookletHtml, 'utf8');
    } else if (format === 'pro' || format === 'propresenter' || format === 'proplaylist') {
      const isPlaylist = Boolean(setlist);
      const proBuffer = isPlaylist
        ? generateProPlaylist(baseTitle, songs, { linesPerSlide: 2 })
        : generateProFile(baseTitle, chordproToSections(songs[0]?.content || '', 2), { includeBlankEnds: true });
      const ext = isPlaylist ? 'proPlaylist' : 'pro';
      const diskFileName = `${uuidv4()}-${cleanBaseName}.${ext}`;
      const targetPath = path.join(uploadsDir, diskFileName);
      await fs.promises.writeFile(targetPath, proBuffer);

      mediaUrl = `/uploads/${diskFileName}`;
      mediaType = ext;
      mediaName = `${baseTitle}.${ext}`;
      mediaSize = proBuffer.length;
    } else {
      // Default to authentic .sbp ZIP Archive
      const zipBuffer = createSbpZipArchive({
        songs,
        setlists: setlist ? [setlist] : [],
        name: baseTitle,
      });
      const diskFileName = `${uuidv4()}-${cleanBaseName}.sbp`;
      const targetPath = path.join(uploadsDir, diskFileName);
      await fs.promises.writeFile(targetPath, zipBuffer);

      mediaUrl = `/uploads/${diskFileName}`;
      mediaType = 'sbp';
      mediaName = `${baseTitle}.sbp`;
      mediaSize = zipBuffer.length;
    }

    const senderName = req.user?.name || req.user?.username || 'Worship Leader';
    const userRole = normalizeRole(req.user?.role) || 'member';
    const postMessage = message.trim() || (setlist ? `🎵 Worship Setlist: ${baseTitle} (${songs.length} songs)` : `🎵 Song: ${baseTitle}`);
    const postTitle = title.trim() || (setlist ? `Worship Setlist: ${baseTitle}` : `Song: ${baseTitle}`);

    let createdRecord = null;

    if (targetType === 'ministry_chat') {
      const result = await db.query(`
        INSERT INTO ministry_chat_messages (
          ministry_id, user_id, sender, sender_role, sender_name, message,
          media_url, media_type, media_name, media_size
        ) VALUES ($1, $2, 'member', $3, $4, $5, $6, $7, $8, $9)
        RETURNING *
      `, [ministryId, req.user?.id || null, userRole, senderName, postMessage, mediaUrl, mediaType, mediaName, mediaSize]);
      createdRecord = result.rows[0];
    } else if (targetType === 'ministry_announcement') {
      const result = await db.query(`
        INSERT INTO ministry_announcements (
          ministry_id, author_id, author_name, author_role, title, content, is_pinned,
          media_url, media_type, media_name, media_size
        ) VALUES ($1, $2, $3, $4, $5, $6, false, $7, $8, $9, $10)
        RETURNING *
      `, [ministryId, req.user?.id || null, senderName, userRole, postTitle, postMessage, mediaUrl, mediaType, mediaName, mediaSize]);
      createdRecord = result.rows[0];
    } else if (targetType === 'general_chat') {
      const result = await db.query(`
        INSERT INTO general_chat_messages (
          user_id, sender_name, sender_role, message,
          media_url, media_type, media_name, media_size
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING *
      `, [req.user?.id || null, senderName, userRole, postMessage, mediaUrl, mediaType, mediaName, mediaSize]);
      createdRecord = result.rows[0];
    } else if (targetType === 'general_announcement') {
      if (!hasRole(userRole, [ROLES.ADMIN, ROLES.PASTOR])) {
        return res.status(403).json({ error: 'Only Pastors and Admins can post to general announcements' });
      }
      const result = await db.query(`
        INSERT INTO general_announcements (
          author_id, author_name, author_role, title, content, is_pinned,
          media_url, media_type, media_name, media_size
        ) VALUES ($1, $2, $3, $4, $5, false, $6, $7, $8, $9)
        RETURNING *
      `, [req.user?.id || null, senderName, userRole, postTitle, postMessage, mediaUrl, mediaType, mediaName, mediaSize]);
      createdRecord = result.rows[0];
    } else {
      return res.status(400).json({ error: 'Unknown target type: ' + targetType });
    }

    res.status(201).json({
      success: true,
      targetType,
      media_url: mediaUrl,
      media_name: mediaName,
      media_type: mediaType,
      media_size: mediaSize,
      post: createdRecord,
    });
  } catch (err) {
    next(err);
  }
});

const analyticsService = require('../services/analyticsService');
const { z, uuidSchema, practiceTrackBodySchema, validate } = require('../validation');

// GET /api/songbook/analytics — Most-played songs & keys used
router.get('/analytics', async (req, res, next) => {
  try {
    const data = await analyticsService.getSongAnalytics(db);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// Practice Mode: Audio Stems / Click / Reference Tracks + BPM & Capo
router.get('/songs/:id/practice-tracks', async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT * FROM song_practice_tracks WHERE song_id = $1 ORDER BY created_at DESC`,
      [req.params.id]
    );
    res.json({ tracks: result.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/songs/:id/practice-tracks', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), validate({ body: practiceTrackBodySchema }), async (req, res, next) => {
  try {
    const { title, track_type = 'reference', audio_url, bpm = null, capo = 0 } = req.body || {};
    if (!title || !audio_url) {
      return res.status(400).json({ error: 'title and audio_url are required' });
    }
    const result = await db.query(
      `INSERT INTO song_practice_tracks (song_id, title, track_type, audio_url, bpm, capo, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [req.params.id, title.trim(), track_type, audio_url.trim(), bpm ? parseInt(bpm, 10) : null, parseInt(capo, 10) || 0, req.user?.name || 'Member']
    );
    res.status(201).json({ success: true, track: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.delete('/songs/:id/practice-tracks/:trackId', requireRole([ROLES.ADMIN, ROLES.PASTOR, ROLES.MANAGER, ROLES.LEADER]), validate({ params: z.object({ id: z.string().min(1), trackId: uuidSchema }) }), async (req, res, next) => {
  try {
    const result = await db.query(
      `DELETE FROM song_practice_tracks WHERE id = $1 AND song_id = $2 RETURNING id`,
      [req.params.trackId, req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Practice track not found' });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
