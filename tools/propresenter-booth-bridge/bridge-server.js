#!/usr/bin/env node
/**
 * ProPresenter 7 Church Booth Companion Bridge
 * Listens on port 5055 for direct Wi-Fi setlist pushes from ServeSync / SongBook.
 * Automatically saves .proPlaylist bundles and imports them into ProPresenter on macOS & Windows.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const dgram = require('dgram');
const { exec } = require('child_process');

const PORT = parseInt(process.env.PORT || '5055', 10);
const HOST = '0.0.0.0';

// Determine save directory
const TMP_DIR = path.join(os.homedir(), 'Downloads', 'ProPresenter_Imports');
if (!fs.existsSync(TMP_DIR)) {
  try {
    fs.mkdirSync(TMP_DIR, { recursive: true });
  } catch (_) {}
}

const server = http.createServer((req, res) => {
  // Enable CORS for local network access
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Playlist-Name, X-Target-OS, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  // Health / Status Check
  if (req.method === 'GET' && (req.url === '/' || req.url === '/api/status' || req.url === '/status')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      status: 'ready',
      version: '1.0.0',
      os: process.platform === 'darwin' ? 'mac' : (process.platform === 'win32' ? 'windows' : 'linux'),
      hostname: os.hostname(),
      downloadsDir: TMP_DIR,
      time: new Date().toISOString(),
    }));
  }

  // Import Playlist Endpoint
  if (req.method === 'POST' && (req.url === '/api/import-playlist' || req.url === '/import-playlist')) {
    const rawName = req.headers['x-playlist-name'] || 'Worship_Setlist';
    const cleanName = decodeURIComponent(rawName).replace(/[^a-zA-Z0-9_-]/g, '_');
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const targetFilePath = path.join(TMP_DIR, `${cleanName}_${timestamp}.proPlaylist`);

    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const buffer = Buffer.concat(chunks);
      if (buffer.length === 0) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Empty file payload' }));
      }

      fs.writeFile(targetFilePath, buffer, (writeErr) => {
        if (writeErr) {
          console.error('[Bridge] Failed to write file:', writeErr);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'Failed to save file on booth computer' }));
        }

        console.log(`[Bridge] Saved .proPlaylist bundle: ${targetFilePath} (${buffer.length} bytes)`);

        // Trigger opening in ProPresenter
        let openCmd = '';
        if (process.platform === 'darwin') {
          // macOS: Open in ProPresenter
          openCmd = `open -a ProPresenter "${targetFilePath}"`;
        } else if (process.platform === 'win32') {
          // Windows: Open in ProPresenter
          openCmd = `start "" "${targetFilePath}"`;
        } else {
          // Linux / fallback
          openCmd = `xdg-open "${targetFilePath}"`;
        }

        exec(openCmd, (execErr, stdout, stderr) => {
          if (execErr) {
            console.warn('[Bridge] Open command notice (may require ProPresenter file association):', execErr.message);
          } else {
            console.log('[Bridge] Successfully triggered ProPresenter auto-import!');
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: true,
            filePath: targetFilePath,
            fileName: path.basename(targetFilePath),
            size: buffer.length,
            message: 'Setlist imported and opened in ProPresenter!',
          }));
        });
      });
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

let currentPort = PORT;

function startServer(portToTry) {
  currentPort = portToTry;
  server.listen(portToTry, HOST, () => {
    console.log('====================================================');
    console.log(`  ProPresenter 7 Companion Bridge Running on Port ${currentPort}`);
    console.log(`  Booth OS: ${process.platform === 'darwin' ? 'macOS (Mac Booth)' : (process.platform === 'win32' ? 'Windows' : process.platform)}`);
    console.log(`  Save Folder: ${TMP_DIR}`);
    console.log('  Listening for ServeSync Wi-Fi setlist pushes...');
    console.log('====================================================');
  });
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && currentPort === 5055) {
    console.warn('[Bridge] Port 5055 is occupied, falling back to port 5057...');
    startServer(5057);
  } else {
    console.error('[Bridge] Server error:', err);
  }
});

startServer(PORT);

// Start UDP Discovery Beacon (port 5056)
const DISCOVERY_PORT = 5056;
try {
  const udpServer = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  udpServer.on('error', (err) => {
    console.warn('[Bridge UDP] Discovery beacon notice:', err.message);
  });

  udpServer.on('message', (msg, rinfo) => {
    try {
      const text = msg.toString();
      const payload = JSON.parse(text);
      if (payload.action === 'DISCOVER_PROPRESENTER' || payload.query === 'DISCOVER_PROPRESENTER') {
        const responseData = JSON.stringify({
          service: 'propresenter-companion-bridge',
          name: os.hostname(),
          os: process.platform === 'darwin' ? 'mac' : (process.platform === 'win32' ? 'windows' : 'linux'),
          bridgePort: currentPort,
          port: 1025,
          status: 'ready',
          time: new Date().toISOString(),
        });
        const respBuf = Buffer.from(responseData);
        udpServer.send(respBuf, rinfo.port, rinfo.address, (sendErr) => {
          if (!sendErr) {
            console.log(`[Bridge UDP] Answered discovery scan from ${rinfo.address}:${rinfo.port}`);
          }
        });
      }
    } catch (_) {}
  });

  udpServer.bind(DISCOVERY_PORT, '0.0.0.0', () => {
    try {
      udpServer.setBroadcast(true);
      console.log(`  [Beacon] Auto-Discovery active on UDP port ${DISCOVERY_PORT}`);
    } catch (_) {}
  });
} catch (udpErr) {
  console.warn('[Bridge UDP] Could not bind UDP discovery socket:', udpErr.message);
}
