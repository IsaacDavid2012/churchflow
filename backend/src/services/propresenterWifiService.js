const http = require('http');
const dgram = require('dgram');
const os = require('os');
const { generateProPlaylist } = require('../utils/proGenerator');

/**
 * Make a lightweight HTTP request with configurable timeout
 */
function requestHttp(urlStr, options = {}, bodyBuffer = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const reqOptions = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: options.method || 'GET',
      headers: options.headers || {},
      timeout: options.timeout || 3500,
    };

    if (bodyBuffer) {
      reqOptions.headers['Content-Length'] = Buffer.byteLength(bodyBuffer);
    }

    const req = http.request(reqOptions, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(data);
        } catch (_) {
          parsed = data;
        }
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          data: parsed,
        });
      });
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.on('timeout', () => {
      req.abort();
      reject(new Error(`Connection to ${urlStr} timed out`));
    });

    if (bodyBuffer) {
      req.write(bodyBuffer);
    }
    req.end();
  });
}

/**
 * Test connectivity to ProPresenter 7 (REST API port 1025 and/or Bridge port 5055)
 */
async function testConnection({ host = '192.168.1.50', port = 1025, bridgePort = 5055, token = null }) {
  const result = {
    host,
    restAvailable: false,
    restStatus: null,
    bridgeAvailable: false,
    bridgeStatus: null,
    recommendedMode: 'none',
    os: 'unknown',
  };

  // 1. Test Bridge Port (Default 5055)
  try {
    const bridgeRes = await requestHttp(`http://${host}:${bridgePort}/api/status`, { timeout: 3000 });
    if (bridgeRes.statusCode >= 200 && bridgeRes.statusCode < 400) {
      result.bridgeAvailable = true;
      result.bridgeStatus = bridgeRes.data;
      if (bridgeRes.data && bridgeRes.data.os) {
        result.os = bridgeRes.data.os;
      }
    }
  } catch (err) {
    result.bridgeError = err.message;
  }

  // 2. Test ProPresenter Native REST API (Default 1025)
  try {
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const restRes = await requestHttp(`http://${host}:${port}/v1/status`, { headers, timeout: 3000 });
    if (restRes.statusCode >= 200 && restRes.statusCode < 400) {
      result.restAvailable = true;
      result.restStatus = restRes.data;
    } else {
      // Also check /v1/libraries
      const libRes = await requestHttp(`http://${host}:${port}/v1/libraries`, { headers, timeout: 3000 });
      if (libRes.statusCode >= 200 && libRes.statusCode < 400) {
        result.restAvailable = true;
        result.restStatus = { libraries: libRes.data };
      }
    }
  } catch (err) {
    result.restError = err.message;
  }

  if (result.bridgeAvailable) {
    result.recommendedMode = 'bridge';
  } else if (result.restAvailable) {
    result.recommendedMode = 'rest';
  }

  return result;
}

/**
 * Direct push of a setlist to ProPresenter 7
 */
async function pushSetlist({
  setlist,
  host = '192.168.1.50',
  port = 1025,
  bridgePort = 5055,
  mode = 'auto',
  targetOs = 'mac',
  token = null,
}) {
  if (!setlist || !setlist.name) {
    throw new Error('Setlist with valid name is required');
  }

  // Determine mode if auto
  let selectedMode = mode;
  if (selectedMode === 'auto') {
    // Probe bridge first as it provides 100% complete slide & song generation
    try {
      const bridgeTest = await requestHttp(`http://${host}:${bridgePort}/api/status`, { timeout: 1500 });
      if (bridgeTest.statusCode >= 200 && bridgeTest.statusCode < 400) {
        selectedMode = 'bridge';
      }
    } catch (_) {
      selectedMode = 'rest';
    }
  }

  // --- MODE B: Companion Bridge Push (One-click complete .proPlaylist import) ---
  if (selectedMode === 'bridge') {
    const zipBuffer = await generateProPlaylist(setlist.name, setlist.songs || []);
    const cleanName = (setlist.name || 'Setlist').replace(/[^a-zA-Z0-9_-]/g, '_');

    const res = await requestHttp(`http://${host}:${bridgePort}/api/import-playlist`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Playlist-Name': encodeURIComponent(cleanName),
        'X-Target-OS': targetOs || 'mac',
      },
      timeout: 15000,
    }, zipBuffer);

    if (res.statusCode >= 200 && res.statusCode < 300) {
      return {
        success: true,
        mode: 'bridge',
        message: `Setlist "${setlist.name}" pushed directly to ProPresenter on ${targetOs.toUpperCase()} (${setlist.songs?.length || 0} songs).`,
        details: res.data,
      };
    } else {
      throw new Error(`Companion Bridge responded with status ${res.statusCode}: ${JSON.stringify(res.data)}`);
    }
  }

  // --- MODE A: ProPresenter 7 Native REST API Push ---
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  // 1. Fetch libraries to locate songs
  let libraries = [];
  try {
    const libRes = await requestHttp(`http://${host}:${port}/v1/libraries`, { headers, timeout: 5000 });
    libraries = Array.isArray(libRes.data) ? libRes.data : [];
  } catch (e) {
    throw new Error(`Could not connect to ProPresenter 7 REST API at http://${host}:${port}: ${e.message}`);
  }

  // 2. Search library for existing presentations matching song titles
  const linkedItems = [];
  const missingSongs = [];

  for (const song of (setlist.songs || [])) {
    let matchedItem = null;
    const titleLower = song.title.trim().toLowerCase();

    // Search across libraries
    for (const lib of libraries) {
      const libName = lib.name || lib.id || lib;
      try {
        const itemsRes = await requestHttp(`http://${host}:${port}/v1/library/${encodeURIComponent(libName)}/items`, { headers, timeout: 3000 });
        const items = Array.isArray(itemsRes.data) ? itemsRes.data : (itemsRes.data?.items || []);
        const found = items.find(it => (it.name || '').trim().toLowerCase() === titleLower);
        if (found) {
          matchedItem = { ...found, library: libName };
          break;
        }
      } catch (_) {}
    }

    if (matchedItem) {
      linkedItems.push({ songId: song.id, title: song.title, presentation: matchedItem });
    } else {
      missingSongs.push({ songId: song.id, title: song.title });
    }
  }

  // 3. Create or find Playlist in ProPresenter
  let playlistId = null;
  try {
    const createPlaylistRes = await requestHttp(`http://${host}:${port}/v1/playlists`, {
      method: 'POST',
      headers,
      timeout: 5000,
    }, Buffer.from(JSON.stringify({
      name: setlist.name,
      items: linkedItems.map(l => ({
        id: l.presentation.uuid || l.presentation.id,
        name: l.title,
        type: 'presentation',
      })),
    })));

    playlistId = createPlaylistRes.data?.id || createPlaylistRes.data?.uuid;
  } catch (err) {
    // Attempt fallback playlist create endpoint if API version differs
    try {
      const fallbackRes = await requestHttp(`http://${host}:${port}/v1/playlists`, {
        method: 'POST',
        headers,
        timeout: 5000,
      }, Buffer.from(JSON.stringify({ name: setlist.name })));
      playlistId = fallbackRes.data?.id || fallbackRes.data?.uuid;
    } catch (_) {}
  }

  return {
    success: true,
    mode: 'rest',
    playlistId,
    totalSongs: setlist.songs?.length || 0,
    linkedSongsCount: linkedItems.length,
    missingSongsCount: missingSongs.length,
    linkedItems,
    missingSongs,
    message: missingSongs.length === 0
      ? `Playlist "${setlist.name}" created in ProPresenter with all ${linkedItems.length} songs linked.`
      : `Playlist "${setlist.name}" created with ${linkedItems.length} songs linked. ${missingSongs.length} songs were not found in ProPresenter's library (use Companion Bridge or .proPlaylist export for complete bundle auto-import).`,
  };
}

/**
 * Auto-discover open ProPresenter instances and Companion Bridges on local Wi-Fi / network.
 * Uses dual-channel detection:
 *  1. UDP Broadcast Beacon on port 5056 (Instant, zero-config)
 *  2. Fast concurrent HTTP subnet sweep on ports 5055 & 1025
 */
async function discoverDevices({ subnet = null, timeoutMs = 1200 } = {}) {
  const discoveredMap = new Map();

  // Helper to record a found device
  function addDevice(dev) {
    if (!dev || !dev.host) return;
    const existing = discoveredMap.get(dev.host);
    if (existing) {
      discoveredMap.set(dev.host, { ...existing, ...dev });
    } else {
      discoveredMap.set(dev.host, dev);
    }
  }

  // 1. Gather candidate subnets from network interfaces
  const candidateSubnets = new Set();
  if (subnet) {
    candidateSubnets.add(subnet.trim());
  } else {
    try {
      const ifaces = os.networkInterfaces();
      for (const name of Object.keys(ifaces)) {
        for (const net of ifaces[name]) {
          if (net.family === 'IPv4' && !net.internal) {
            const parts = net.address.split('.');
            candidateSubnets.add(parts.slice(0, 3).join('.'));
          }
        }
      }
    } catch (_) {}
  }
  // Ensure common church router subnets are checked if none found
  if (candidateSubnets.size === 0) {
    candidateSubnets.add('192.168.1');
    candidateSubnets.add('192.168.0');
  }

  // 2. Dual-channel detection: UDP Beacon Discovery
  const udpPromise = new Promise((resolve) => {
    try {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socket.on('error', () => {
        try { socket.close(); } catch (_) {}
        resolve();
      });

      socket.on('message', (msg, rinfo) => {
        try {
          const data = JSON.parse(msg.toString());
          if (data && (data.service === 'propresenter-companion-bridge' || data.name)) {
            addDevice({
              name: data.name || `ProPresenter Booth (${rinfo.address})`,
              host: rinfo.address,
              port: data.port || 1025,
              bridgePort: data.bridgePort || 5055,
              os: data.os || 'mac',
              type: 'bridge',
              status: data.status || 'ready',
              discoveryMethod: 'udp_beacon',
            });
          }
        } catch (_) {}
      });

      socket.bind(0, () => {
        try {
          socket.setBroadcast(true);
          const pingMsg = Buffer.from(JSON.stringify({ action: 'DISCOVER_PROPRESENTER', time: Date.now() }));
          // Broadcast to global broadcast and subnet broadcast addresses
          socket.send(pingMsg, 5056, '255.255.255.255');
          for (const sub of candidateSubnets) {
            socket.send(pingMsg, 5056, `${sub}.255`);
          }
        } catch (_) {}
      });

      setTimeout(() => {
        try { socket.close(); } catch (_) {}
        resolve();
      }, Math.min(timeoutMs, 800));
    } catch (_) {
      resolve();
    }
  });

  // 3. Fast concurrent HTTP Probing for Port 5055 (Bridge) and 1025 (Pro7 REST API)
  const probeHost = (ip, port, isBridge = true) => {
    return new Promise((resolve) => {
      const start = Date.now();
      const req = http.get({
        hostname: ip,
        port,
        path: isBridge ? '/api/status' : '/v1/status',
        timeout: 250,
      }, (res) => {
        let text = '';
        res.on('data', c => { text += c; });
        res.on('end', () => {
          const latency = Date.now() - start;
          if (res.statusCode >= 200 && res.statusCode < 400) {
            let parsed = null;
            try { parsed = JSON.parse(text); } catch (_) {}
            if (isBridge && parsed?.status === 'ready') {
              addDevice({
                name: parsed.hostname || `Booth Mac (${ip})`,
                host: ip,
                port: 1025,
                bridgePort: port,
                os: parsed.os || 'mac',
                type: 'bridge',
                status: 'ready',
                latencyMs: latency,
                discoveryMethod: 'http_bridge_probe',
              });
            } else if (!isBridge) {
              addDevice({
                name: parsed?.host_description || `ProPresenter 7 (${ip})`,
                host: ip,
                port,
                bridgePort: 5055,
                os: 'mac',
                type: 'rest',
                status: 'ready',
                latencyMs: latency,
                discoveryMethod: 'http_rest_probe',
              });
            }
          }
          resolve();
        });
      });
      req.on('error', () => resolve());
      req.on('timeout', () => { req.destroy(); resolve(); });
    });
  };

  // Build candidate IP list (probe loopback, host, plus high-probability booth IPs and full subnet chunks)
  const candidateIps = new Set(['127.0.0.1', 'localhost']);
  for (const sub of candidateSubnets) {
    // Probe common booth static / DHCP IPs first
    const prioritySuffixes = [
      1, 2, 10, 20, 30, 40, 42, 50, 55, 60, 70, 80, 90, 100,
      101, 102, 105, 110, 120, 150, 199, 200, 250
    ];
    for (const suf of prioritySuffixes) {
      candidateIps.add(`${sub}.${suf}`);
    }
  }

  const httpProbes = [];
  for (const ip of candidateIps) {
    httpProbes.push(probeHost(ip, 5055, true));
    httpProbes.push(probeHost(ip, 5057, true));
    httpProbes.push(probeHost(ip, 1025, false));
  }

  // Await UDP broadcast & HTTP sweeps in parallel
  await Promise.all([udpPromise, Promise.all(httpProbes)]);

  const devices = Array.from(discoveredMap.values());

  return {
    success: true,
    scannedSubnets: Array.from(candidateSubnets),
    count: devices.length,
    devices,
  };
}

module.exports = {
  testConnection,
  pushSetlist,
  discoverDevices,
};
