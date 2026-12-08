import React, { useState, useEffect } from 'react';
import { X, Wifi, CheckCircle2, AlertTriangle, RefreshCw, Send, Monitor, Settings, Download, ExternalLink, Radio, Search, Laptop, Check } from 'lucide-react';
import { api, getAccessToken } from '../api';

export default function ProPresenterWifiModal({ setlist, onClose, onShowToast }) {
  const [host, setHost] = useState('192.168.1.50');
  const [port, setPort] = useState(1025);
  const [bridgePort, setBridgePort] = useState(5055);
  const [mode, setMode] = useState('auto'); // 'auto' | 'bridge' | 'rest'
  const [targetOs, setTargetOs] = useState('mac'); // 'mac' | 'windows'
  const [token, setToken] = useState('');

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [pushing, setPushing] = useState(false);
  const [pushResult, setPushResult] = useState(null);
  const [showConfig, setShowConfig] = useState(false);
  const [sendingFile, setSendingFile] = useState(false);

  // Auto-scan Wi-Fi devices state
  const [scanning, setScanning] = useState(false);
  const [discoveredDevices, setDiscoveredDevices] = useState([]);
  const [hasScanned, setHasScanned] = useState(false);

  // Load saved church ProPresenter settings
  useEffect(() => {
    async function loadConfig() {
      try {
        const data = await api.getProPresenterConfig();
        if (data) {
          if (data.propresenter_host) setHost(data.propresenter_host);
          if (data.propresenter_port) setPort(data.propresenter_port);
          if (data.propresenter_bridge_port) setBridgePort(data.propresenter_bridge_port);
          if (data.propresenter_mode) setMode(data.propresenter_mode);
          if (data.propresenter_target_os) setTargetOs(data.propresenter_target_os);
          if (data.propresenter_token) setToken(data.propresenter_token);
        }
      } catch (err) {
        console.warn('Failed to load ProPresenter config:', err);
      }
    }
    loadConfig();
  }, []);

  async function probeClientLan() {
    const discovered = [];
    if (window.location.protocol === 'https:') return discovered; // browsers block http:// LAN calls from https pages
    const candidateSubnets = ['192.168.1', '192.168.0', '10.0.0'];
    if (host && host.includes('.')) {
      const parts = host.split('.');
      if (parts.length === 4) candidateSubnets.unshift(parts.slice(0, 3).join('.'));
    }
    const prioritySuffixes = [1, 2, 10, 20, 30, 40, 42, 50, 55, 60, 70, 80, 90, 100, 101, 105, 110, 120, 150, 200];
    const probes = [];

    for (const sub of candidateSubnets) {
      for (const suf of prioritySuffixes) {
        const ip = `${sub}.${suf}`;
        for (const bp of [5055, 5057]) {
          probes.push(
            fetch(`http://${ip}:${bp}/api/status`, { signal: AbortSignal.timeout(400) })
              .then(res => res.ok ? res.json() : null)
              .then(data => {
                if (data?.status === 'ready') {
                  discovered.push({
                    name: data.hostname || `Booth Mac (${ip})`,
                    host: ip,
                    port: 1025,
                    bridgePort: bp,
                    os: data.os || 'mac',
                    type: 'bridge',
                    status: 'ready',
                  });
                }
              })
              .catch(() => {})
          );
        }
        probes.push(
          fetch(`http://${ip}:1025/v1/status`, { signal: AbortSignal.timeout(400) })
            .then(res => res.ok ? res.json() : null)
            .then(data => {
              if (data) {
                discovered.push({
                  name: data?.host_description || `ProPresenter 7 (${ip})`,
                  host: ip,
                  port: 1025,
                  bridgePort: 5055,
                  os: 'mac',
                  type: 'rest',
                  status: 'ready',
                });
              }
            })
            .catch(() => {})
        );
      }
    }

    await Promise.allSettled(probes);
    return discovered;
  }

  async function handleScanDevices() {
    setScanning(true);
    setHasScanned(true);
    try {
      const [serverRes, clientFound] = await Promise.all([
        api.discoverProPresenterDevices().catch(() => ({ devices: [] })),
        probeClientLan().catch(() => []),
      ]);

      const map = new Map();
      for (const d of (serverRes?.devices || [])) map.set(d.host, d);
      for (const d of (clientFound || [])) map.set(d.host, { ...(map.get(d.host) || {}), ...d });

      const list = Array.from(map.values());
      setDiscoveredDevices(list);
      if (list.length > 0) {
        if (onShowToast) onShowToast(`Found ${list.length} ProPresenter booth computer${list.length > 1 ? 's' : ''}!`, 'success');
        const first = list[0];
        if (host === '192.168.1.50' || !list.some(d => d.host === host)) {
          handleSelectDiscoveredDevice(first);
        }
      } else {
        if (onShowToast) onShowToast('No open ProPresenter booths discovered on this Wi-Fi network', 'info');
      }
    } catch (err) {
      console.warn('Scan failed:', err);
      if (onShowToast) onShowToast('Wi-Fi scan error: ' + err.message, 'error');
    } finally {
      setScanning(false);
    }
  }

  function handleSelectDiscoveredDevice(dev) {
    if (!dev) return;
    if (dev.host) setHost(dev.host);
    if (dev.port) setPort(dev.port);
    if (dev.bridgePort) setBridgePort(dev.bridgePort);
    if (dev.os) setTargetOs(dev.os);
    // Trigger immediate connection test to confirm
    setTimeout(() => {
      handleTestConnectionWithParams(dev.host, dev.port, dev.bridgePort);
    }, 100);
  }

  async function handleTestConnectionWithParams(targetHost, targetPort, targetBridgePort) {
    setTesting(true);
    setTestResult(null);
    try {
      const data = await api.testProPresenterConnection({
        host: targetHost || host,
        port: parseInt(targetPort || port, 10),
        bridgePort: parseInt(targetBridgePort || bridgePort, 10),
        token,
      });
      setTestResult(data);
      if (data.bridgeAvailable || data.restAvailable) {
        if (onShowToast) onShowToast('Connected to Church Booth ProPresenter!', 'success');
      } else {
        if (onShowToast) onShowToast('Booth computer not reachable. Check IP and Wi-Fi.', 'error');
      }
    } catch (err) {
      setTestResult({
        bridgeAvailable: false,
        restAvailable: false,
        error: err.message,
      });
      if (onShowToast) onShowToast('Connection failed: ' + err.message, 'error');
    } finally {
      setTesting(false);
    }
  }

  async function handleTestConnection() {
    handleTestConnectionWithParams(host, port, bridgePort);
  }

  async function handleSaveConfig() {
    try {
      await api.updateProPresenterConfig({
        propresenter_host: host,
        propresenter_port: parseInt(port, 10),
        propresenter_bridge_port: parseInt(bridgePort, 10),
        propresenter_mode: mode,
        propresenter_target_os: targetOs,
        propresenter_token: token,
      });
      if (onShowToast) onShowToast('ProPresenter Wi-Fi settings saved', 'success');
      setShowConfig(false);
    } catch (err) {
      if (onShowToast) onShowToast('Failed to save settings: ' + err.message, 'error');
    }
  }

  // Works everywhere with nothing running on the Mac: share sheet on phones, download on desktop
  async function handleSendFile() {
    if (!setlist) return;
    setSendingFile(true);
    try {
      const token = getAccessToken();
      const res = await fetch(`/api/songbook/setlists/${setlist.id}/export/propresenter`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Export failed (' + res.status + ')');
      const blob = await res.blob();
      const fname = `${(setlist.name || 'Worship_Set').replace(/[/\\?%*:|"<>]/g, '_')}.proPlaylist`;
      const file = new File([blob], fname, { type: 'application/octet-stream' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: fname });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        if (onShowToast) onShowToast('Downloaded - open the file on the Mac to import into ProPresenter', 'success');
      }
    } catch (err) {
      if (err?.name !== 'AbortError' && onShowToast) onShowToast('Could not send file: ' + err.message, 'error');
    } finally {
      setSendingFile(false);
    }
  }

  async function handlePushSetlist() {
    if (!setlist) return;
    setPushing(true);
    setPushResult(null);
    try {
      const data = await api.pushSetlistToProPresenter(setlist.id, {
        host,
        port: parseInt(port, 10),
        bridgePort: parseInt(bridgePort, 10),
        mode,
        targetOs,
        token,
      });
      setPushResult(data);
      if (data.success) {
        if (onShowToast) onShowToast(data.message || 'Setlist pushed to ProPresenter 7!', 'success');
      }
    } catch (err) {
      const msg = err.message;
      setPushResult({ success: false, error: msg });
      if (onShowToast) onShowToast('Push failed: ' + msg, 'error');
    } finally {
      setPushing(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150">
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/60 dark:bg-slate-800/40">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-500/10 border border-orange-500/20 flex items-center justify-center text-orange-600 dark:text-orange-400">
              <Wifi className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white leading-tight">
                Push to ProPresenter 7
              </h3>
              <p className="text-xs text-slate-500">
                Direct Wi-Fi Setlist Push • Mac & Windows
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setShowConfig(!showConfig)}
              className={`p-1.5 rounded-lg transition-colors ${
                showConfig ? 'bg-orange-500 text-white' : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Configure Network & IP"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body Content */}
        <div className="p-6 space-y-4">
          {/* Auto-Discovery Scanner Bar */}
          <div className="p-3.5 rounded-xl bg-orange-500/5 dark:bg-orange-950/20 border border-orange-500/20">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className={`w-2.5 h-2.5 rounded-full ${scanning ? 'bg-orange-500 animate-ping' : 'bg-orange-500'}`} />
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block leading-tight">
                    Wi-Fi Auto-Discovery
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Scan church Wi-Fi for open ProPresenter booths
                  </span>
                </div>
              </div>
              <button
                onClick={handleScanDevices}
                disabled={scanning}
                className="px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all"
              >
                {scanning ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Scanning...</span>
                  </>
                ) : (
                  <>
                    <Radio className="w-3.5 h-3.5" />
                    <span>Scan Wi-Fi</span>
                  </>
                )}
              </button>
            </div>

            {/* Scanning radar indicator */}
            {scanning && (
              <div className="mt-2.5 pt-2.5 border-t border-orange-500/20 flex items-center gap-2 text-[11px] text-orange-600 dark:text-orange-400 animate-pulse">
                <Radio className="w-4 h-4 animate-spin text-orange-500" />
                <span>Broadcasting beacon & scanning local subnet for ProPresenter 7...</span>
              </div>
            )}

            {/* Discovered devices list */}
            {discoveredDevices.length > 0 && (
              <div className="mt-2.5 pt-2.5 border-t border-orange-500/20 space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Discovered Booth Devices ({discoveredDevices.length})
                </p>
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {discoveredDevices.map((dev, idx) => {
                    const isSelected = host === dev.host;
                    return (
                      <div
                        key={idx}
                        onClick={() => handleSelectDiscoveredDevice(dev)}
                        className={`p-2 rounded-lg border text-xs cursor-pointer flex items-center justify-between transition-all ${
                          isSelected
                            ? 'bg-orange-500/10 border-orange-500/40 text-orange-950 dark:text-orange-200'
                            : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-orange-300'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <Laptop className={`w-4 h-4 ${isSelected ? 'text-orange-500' : 'text-slate-400'}`} />
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {dev.name || 'ProPresenter Booth'}
                              </span>
                              <span className="text-[10px] px-1.5 py-0.2 rounded font-medium bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                                {dev.os === 'mac' ? 'macOS' : 'Windows'}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                              {dev.host}:{dev.bridgePort || dev.port} {dev.latencyMs ? `• ${dev.latencyMs}ms` : ''}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`px-2 py-1 rounded text-[11px] font-semibold flex items-center gap-1 ${
                            isSelected
                              ? 'bg-orange-500 text-white'
                              : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 hover:bg-orange-500 hover:text-white'
                          }`}
                        >
                          {isSelected ? (
                            <>
                              <Check className="w-3 h-3" />
                              <span>Connected</span>
                            </>
                          ) : (
                            <span>Select</span>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {hasScanned && !scanning && discoveredDevices.length === 0 && (
              <div className="mt-2.5 pt-2.5 border-t border-orange-500/20 text-[11px] text-slate-500 dark:text-slate-400 flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                <span>
                  No devices answered yet. Ensure the booth Mac is awake on this Wi-Fi, or enter its IP address below.
                </span>
              </div>
            )}
          </div>

          {/* Target Computer Status Banner */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300">
                <Monitor className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Booth Mac: <span className="font-mono text-orange-600 dark:text-orange-400">{host}</span>
                </p>
                <p className="text-[11px] text-slate-400">
                  Target OS: {targetOs === 'mac' ? 'macOS (Booth Mac)' : 'Windows'} • Mode: {mode.toUpperCase()}
                </p>
              </div>
            </div>

            <button
              onClick={handleTestConnection}
              disabled={testing}
              className="px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition-all"
            >
              {testing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
              Test Ping
            </button>
          </div>

          {/* Test Status Indicator */}
          {testResult && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                testResult.bridgeAvailable || testResult.restAvailable
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
              }`}
            >
              {testResult.bridgeAvailable || testResult.restAvailable ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
              )}
              <div className="flex-1">
                <p className="font-semibold">
                  {testResult.bridgeAvailable
                    ? 'ProPresenter Booth Bridge Ready (Full Auto-Import)'
                    : testResult.restAvailable
                    ? 'ProPresenter 7 REST API Connected'
                    : 'Booth Computer Unreachable'}
                </p>
                <p className="text-[11px] opacity-80 mt-0.5">
                  {testResult.bridgeAvailable
                    ? `Detected OS: ${testResult.os?.toUpperCase() || targetOs.toUpperCase()} on port ${bridgePort}. Ready for 1-click bundle push.`
                    : testResult.restAvailable
                    ? `Connected to ProPresenter 7 Native API on port ${port}.`
                    : (testResult.error || 'Ensure both device and booth computer are on the church Wi-Fi.')}
                </p>
              </div>
            </div>
          )}

          {/* Settings Drawer (Expandable) */}
          {showConfig && (
            <div className="p-4 rounded-xl bg-slate-100/70 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 space-y-3">
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                Booth Connection Settings
              </h4>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Host IP Address</label>
                  <input
                    type="text"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="192.168.1.50"
                    className="w-full mt-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Target Operating System</label>
                  <select
                    value={targetOs}
                    onChange={(e) => setTargetOs(e.target.value)}
                    className="w-full mt-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
                  >
                    <option value="mac">macOS (Booth Mac)</option>
                    <option value="windows">Windows PC</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Pro7 REST Port</label>
                  <input
                    type="number"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    className="w-full mt-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Bridge Port</label>
                  <input
                    type="number"
                    value={bridgePort}
                    onChange={(e) => setBridgePort(e.target.value)}
                    className="w-full mt-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
              </div>
              <button
                onClick={handleSaveConfig}
                className="w-full py-1.5 rounded-lg bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 text-white text-xs font-semibold transition-colors"
              >
                Save Booth Settings
              </button>
            </div>
          )}

          {/* Setlist Summary Card */}
          <div className="p-4 rounded-xl border border-orange-500/20 bg-orange-500/5 dark:bg-orange-950/20">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Setlist to Push:</span>
              <span className="text-xs px-2 py-0.5 rounded-full font-bold bg-orange-500 text-white">
                {setlist?.songs?.length || 0} Songs
              </span>
            </div>
            <h4 className="text-sm font-bold text-orange-600 dark:text-orange-400 mb-2">{setlist?.name}</h4>
            <div className="flex flex-wrap gap-1">
              {(setlist?.songs || []).map((s, idx) => (
                <span
                  key={s.id || idx}
                  className="text-[11px] px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  {s.title}
                </span>
              ))}
            </div>
          </div>

          {/* Push Result Banner */}
          {pushResult && (
            <div
              className={`p-3 rounded-xl border text-xs ${
                pushResult.success
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-800 dark:text-rose-300'
              }`}
            >
              <p className="font-bold">{pushResult.message || (pushResult.success ? 'Pushed successfully!' : 'Push Error')}</p>
              {pushResult.missingSongsCount > 0 && (
                <p className="text-[11px] mt-1 opacity-90">
                  {pushResult.missingSongsCount} songs need to be added to ProPresenter library first, or start the Companion Bridge for zero-touch auto-import.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-slate-50/80 dark:bg-slate-800/40 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <button
            onClick={handleSendFile}
            disabled={sendingFile}
            className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 flex items-center gap-1.5 transition-all disabled:opacity-50"
            title="Downloads the .proPlaylist (or opens the share sheet on iPhone). Open it on the Mac to import into ProPresenter - nothing needs to run there."
          >
            {sendingFile ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Send to Mac (file)
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handlePushSetlist}
              disabled={pushing}
              className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-orange-600 hover:bg-orange-500 flex items-center gap-1.5 shadow-md shadow-orange-600/20 transition-all disabled:opacity-50"
            >
              {pushing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Push via Wi-Fi (same network)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
