import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import api from '../api/client';

// Phone-side helpers: the phone talks to the booth Mac directly over church Wi-Fi
// (the ServeSync server is NOT on the church network and can't reach it).
async function fetchJsonTimeout(url, ms = 500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const text = await res.text();
    try { return JSON.parse(text); } catch (_) { return {}; }
  } catch (_) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function scanLanForBooth(hintHost) {
  const subnets = [];
  if (hintHost && /^\d+\.\d+\.\d+\.\d+$/.test(hintHost)) subnets.push(hintHost.split('.').slice(0, 3).join('.'));
  for (const s of ['192.168.1', '192.168.0', '10.0.0', '192.168.68', '172.20.10']) if (!subnets.includes(s)) subnets.push(s);

  const found = new Map();
  const ips = [];
  for (const sub of subnets) for (let i = 1; i <= 254; i++) ips.push(`${sub}.${i}`);

  const BATCH = 120;
  for (let i = 0; i < ips.length; i += BATCH) {
    await Promise.all(ips.slice(i, i + BATCH).map(async (ip) => {
      const b = await fetchJsonTimeout(`http://${ip}:5055/api/status`, 450);
      if (b && b.status === 'ready') {
        found.set(ip, { name: b.hostname || `Booth (${ip})`, host: ip, port: 1025, bridgePort: 5055, os: b.os || 'mac', type: 'bridge' });
      }
    }));
    if (found.size > 0) break; // stop at the first subnet batch that finds a booth
  }
  return Array.from(found.values());
}

export default function ProPresenterWifiModal({ visible, setlist, onClose, isDark = false }) {
  const [host, setHost] = useState('192.168.1.50');
  const [port, setPort] = useState('1025');
  const [bridgePort, setBridgePort] = useState('5055');
  const [targetOs, setTargetOs] = useState('mac'); // 'mac' | 'windows'
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [pushing, setPushing] = useState(false);
  const [showConfig, setShowConfig] = useState(false);

  // Auto-scan Wi-Fi state
  const [scanning, setScanning] = useState(false);
  const [discoveredDevices, setDiscoveredDevices] = useState([]);
  const [hasScanned, setHasScanned] = useState(false);

  useEffect(() => {
    async function loadConfig() {
      try {
        const cfg = await api.getProPresenterConfig();
        if (cfg) {
          if (cfg.propresenter_host) setHost(cfg.propresenter_host);
          if (cfg.propresenter_port) setPort(String(cfg.propresenter_port));
          if (cfg.propresenter_bridge_port) setBridgePort(String(cfg.propresenter_bridge_port));
          if (cfg.propresenter_target_os) setTargetOs(cfg.propresenter_target_os);
        }
      } catch (_) {}
    }
    if (visible) {
      loadConfig();
    }
  }, [visible]);

  async function handleScan() {
    setScanning(true);
    setHasScanned(true);
    try {
      const list = await scanLanForBooth(host);
      setDiscoveredDevices(list);
      if (list.length > 0) {
        handleSelectDiscoveredDevice(list[0]);
      } else {
        Alert.alert(
          'No booth found',
          'Nothing answered on this Wi-Fi. You can still tap "Send to Mac" to share the file (AirDrop / Nearby Share) — no software needed on the Mac.'
        );
      }
    } catch (err) {
      Alert.alert('Scan Failed', err.message);
    } finally {
      setScanning(false);
    }
  }

  function handleSelectDiscoveredDevice(dev) {
    if (!dev) return;
    if (dev.host) setHost(dev.host);
    if (dev.port) setPort(String(dev.port));
    if (dev.bridgePort) setBridgePort(String(dev.bridgePort));
    if (dev.os) setTargetOs(dev.os);
    setTimeout(() => {
      handleTestWithParams(dev.host, dev.port, dev.bridgePort);
    }, 100);
  }

  async function handleTestWithParams(targetHost, targetPort, targetBridgePort) {
    setTesting(true);
    setTestResult(null);
    try {
      const h = targetHost || host;
      const bp = parseInt(targetBridgePort || bridgePort, 10);
      const b = await fetchJsonTimeout(`http://${h}:${bp}/api/status`, 2500);
      const res = { bridgeAvailable: Boolean(b && b.status === 'ready'), restAvailable: false };
      setTestResult(res);
      if (res.bridgeAvailable) {
        Alert.alert('Connected', 'Booth Mac is online and ready for one-tap push!');
      } else {
        Alert.alert('Not Reachable', 'Booth helper not found at that IP. Use "Send to Mac" to share the file instead.');
      }
    } catch (err) {
      setTestResult({ error: err.message });
    } finally {
      setTesting(false);
    }
  }

  async function handleTest() {
    handleTestWithParams(host, port, bridgePort);
  }

  async function downloadPlaylistFile() {
    const cleanName = (setlist.name || 'Worship_Set').replace(/[/\\?%*:|"<>]/g, '_');
    const fileUri = `${FileSystem.cacheDirectory}${cleanName}.proPlaylist`;
    const token = api.accessToken;
    const dl = await FileSystem.downloadAsync(api.getSongbookSetlistProUrl(setlist.id), fileUri, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (dl.status && dl.status >= 400) throw new Error(`Export failed (status ${dl.status})`);
    return { uri: dl.uri, cleanName };
  }

  // Share sheet: AirDrop / Nearby Share / Files — nothing needs to run on the Mac
  async function handleShareFile() {
    if (!setlist) return;
    setPushing(true);
    try {
      const { uri, cleanName } = await downloadPlaylistFile();
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, {
          mimeType: 'application/octet-stream',
          dialogTitle: `Send ${cleanName}.proPlaylist to the Mac`,
          UTI: 'public.data',
        });
      } else {
        Alert.alert('Saved', `File saved to ${uri}`);
      }
    } catch (err) {
      Alert.alert('Share Failed', err.message);
    } finally {
      setPushing(false);
    }
  }

  // One-tap push straight from the phone to the booth helper; falls back to share sheet
  async function handlePush() {
    if (!setlist) return;
    setPushing(true);
    try {
      const status = await fetchJsonTimeout(`http://${host}:${parseInt(bridgePort, 10)}/api/status`, 2500);
      if (!status || status.status !== 'ready') {
        setPushing(false);
        Alert.alert(
          'Booth helper not running',
          'Sending the file with the share sheet instead (AirDrop / Nearby Share). Open it on the Mac to import into ProPresenter.',
          [{ text: 'OK', onPress: handleShareFile }]
        );
        return;
      }
      const { uri, cleanName } = await downloadPlaylistFile();
      const up = await FileSystem.uploadAsync(`http://${host}:${parseInt(bridgePort, 10)}/api/import-playlist`, uri, {
        httpMethod: 'POST',
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
        headers: { 'Content-Type': 'application/octet-stream', 'X-Playlist-Name': encodeURIComponent(cleanName) },
      });
      if (up.status >= 200 && up.status < 300) {
        Alert.alert('Sent', 'Setlist sent to ProPresenter on the booth Mac.');
        onClose();
      } else {
        throw new Error(`Booth responded ${up.status}`);
      }
    } catch (err) {
      Alert.alert('Push Failed', err.message);
    } finally {
      setPushing(false);
    }
  }

  if (!visible || !setlist) return null;

  const bg = isDark ? '#0f172a' : '#ffffff';
  const cardBg = isDark ? '#1e293b' : '#f8fafc';
  const text = isDark ? '#f8fafc' : '#0f172a';
  const subText = isDark ? '#94a3b8' : '#64748b';
  const border = isDark ? '#334155' : '#e2e8f0';

  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 9999, elevation: 50 }]}>
      <View style={styles.overlay}>
        <View style={[styles.card, { backgroundColor: bg, borderColor: border }]}>
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: border, backgroundColor: cardBg }]}>
            <View style={styles.headerLeft}>
              <View style={styles.iconCircle}>
                <Ionicons name="wifi" size={18} color="#ea580c" />
              </View>
              <View>
                <Text style={[styles.title, { color: text }]}>Push to ProPresenter 7</Text>
                <Text style={[styles.subtitle, { color: subText }]}>Direct Church Wi-Fi Push</Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color={subText} />
            </TouchableOpacity>
          </View>

          {/* Body */}
          <View style={styles.body}>
            {/* Auto-Discovery Scanner Card */}
            <View style={[styles.scanBox, { backgroundColor: isDark ? 'rgba(234, 88, 12, 0.08)' : '#fff7ed', borderColor: 'rgba(234, 88, 12, 0.25)' }]}>
              <View style={styles.scanRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.scanTitle, { color: text }]}>Wi-Fi Auto-Discovery</Text>
                  <Text style={[styles.scanSub, { color: subText }]}>Scan church Wi-Fi for open ProPresenter booths</Text>
                </View>
                <TouchableOpacity
                  onPress={handleScan}
                  disabled={scanning}
                  style={styles.scanBtn}
                >
                  {scanning ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <>
                      <Ionicons name="radio-outline" size={14} color="#ffffff" />
                      <Text style={styles.scanBtnText}>Scan</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>

              {scanning && (
                <View style={styles.scanningIndicator}>
                  <Text style={{ fontSize: 11, color: '#ea580c' }}>Broadcasting beacon on Wi-Fi subnet...</Text>
                </View>
              )}

              {discoveredDevices.length > 0 && (
                <View style={styles.discoveredList}>
                  <Text style={[styles.discoveredHeader, { color: subText }]}>
                    Discovered Devices ({discoveredDevices.length})
                  </Text>
                  {discoveredDevices.map((dev, idx) => {
                    const isSelected = host === dev.host;
                    return (
                      <TouchableOpacity
                        key={idx}
                        onPress={() => handleSelectDiscoveredDevice(dev)}
                        style={[
                          styles.discoveredItem,
                          {
                            backgroundColor: isSelected ? 'rgba(234, 88, 12, 0.15)' : (isDark ? '#1e293b' : '#ffffff'),
                            borderColor: isSelected ? '#ea580c' : border,
                          },
                        ]}
                      >
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Ionicons name="laptop-outline" size={14} color={isSelected ? '#ea580c' : subText} />
                            <Text style={[styles.devName, { color: text }]} numberOfLines={1}>
                              {dev.name || 'ProPresenter Booth'}
                            </Text>
                            <View style={styles.osBadge}>
                              <Text style={styles.osBadgeText}>{dev.os === 'mac' ? 'macOS' : 'Win'}</Text>
                            </View>
                          </View>
                          <Text style={[styles.devSub, { color: subText }]}>
                            {dev.host}:{dev.bridgePort || dev.port}
                          </Text>
                        </View>
                        <View style={[styles.selectBadge, isSelected && { backgroundColor: '#ea580c' }]}>
                          <Text style={[styles.selectBadgeText, isSelected && { color: '#ffffff' }]}>
                            {isSelected ? 'Connected' : 'Select'}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>

            {/* Booth Info Card */}
            <View style={[styles.boothBox, { backgroundColor: cardBg, borderColor: border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.boothTitle, { color: text }]}>
                  Booth Mac: <Text style={{ color: '#ea580c', fontFamily: 'monospace' }}>{host}</Text>
                </Text>
                <Text style={[styles.boothSub, { color: subText }]}>
                  OS: {targetOs.toUpperCase()} • {setlist.songs?.length || setlist.songIds?.length || 0} Songs in Setlist
                </Text>
              </View>
              <TouchableOpacity
                onPress={handleTest}
                disabled={testing}
                style={[styles.pingBtn, { backgroundColor: isDark ? '#334155' : '#e2e8f0' }]}
              >
                {testing ? (
                  <ActivityIndicator size="small" color="#ea580c" />
                ) : (
                  <Text style={[styles.pingBtnText, { color: text }]}>Test Ping</Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Config Toggle */}
            <TouchableOpacity
              onPress={() => setShowConfig(!showConfig)}
              style={styles.configToggle}
            >
              <Ionicons name="settings-outline" size={14} color="#ea580c" />
              <Text style={styles.configToggleText}>
                {showConfig ? 'Hide Network Config' : 'Configure IP / Ports'}
              </Text>
            </TouchableOpacity>

            {showConfig && (
              <View style={[styles.configBox, { backgroundColor: cardBg, borderColor: border }]}>
                <Text style={[styles.fieldLabel, { color: subText }]}>Booth Host IP</Text>
                <TextInput
                  value={host}
                  onChangeText={setHost}
                  placeholder="192.168.1.50"
                  placeholderTextColor={subText}
                  style={[styles.input, { backgroundColor: bg, borderColor: border, color: text }]}
                />

                <View style={styles.rowInputs}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.fieldLabel, { color: subText }]}>Pro7 Port</Text>
                    <TextInput
                      value={port}
                      onChangeText={setPort}
                      keyboardType="numeric"
                      style={[styles.input, { backgroundColor: bg, borderColor: border, color: text }]}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.fieldLabel, { color: subText }]}>Bridge Port</Text>
                    <TextInput
                      value={bridgePort}
                      onChangeText={setBridgePort}
                      keyboardType="numeric"
                      style={[styles.input, { backgroundColor: bg, borderColor: border, color: text }]}
                    />
                  </View>
                </View>
              </View>
            )}

            {/* Setlist Name Card */}
            <View style={styles.setlistPill}>
              <Text style={styles.setlistPillName}>{setlist.name}</Text>
              <Text style={styles.setlistPillCount}>{setlist.songs?.length || setlist.songIds?.length || 0} songs</Text>
            </View>
          </View>

          {/* Footer Actions */}
          <View style={[styles.footer, { borderTopColor: border, backgroundColor: cardBg }]}>
            <TouchableOpacity onPress={onClose} style={styles.cancelBtn}>
              <Text style={[styles.cancelBtnText, { color: subText }]}>Cancel</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleShareFile}
              disabled={pushing}
              style={[styles.pushBtn, { backgroundColor: isDark ? '#334155' : '#0f172a' }]}
            >
              <Ionicons name="share-outline" size={14} color="#ffffff" />
              <Text style={styles.pushBtnText}>Send to Mac</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handlePush}
              disabled={pushing}
              style={styles.pushBtn}
            >
              {pushing ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <>
                  <Ionicons name="send" size={14} color="#ffffff" />
                  <Text style={styles.pushBtnText}>One-tap Push</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(234, 88, 12, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  subtitle: {
    fontSize: 11,
  },
  closeBtn: {
    padding: 4,
  },
  body: {
    padding: 16,
    gap: 12,
  },
  boothBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  boothTitle: {
    fontSize: 12,
    fontWeight: 'bold',
  },
  boothSub: {
    fontSize: 11,
    marginTop: 2,
  },
  pingBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  pingBtnText: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  configToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
  },
  configToggleText: {
    fontSize: 11,
    color: '#ea580c',
    fontWeight: '600',
  },
  configBox: {
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  fieldLabel: {
    fontSize: 10,
    fontWeight: 'bold',
  },
  input: {
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 12,
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 8,
  },
  setlistPill: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(234, 88, 12, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(234, 88, 12, 0.25)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  setlistPillName: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#ea580c',
  },
  setlistPillCount: {
    fontSize: 11,
    fontWeight: 'bold',
    color: '#ea580c',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    gap: 10,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  cancelBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  pushBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#ea580c',
  },
  pushBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  scanBox: {
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  scanRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  scanTitle: {
    fontSize: 13,
    fontWeight: 'bold',
  },
  scanSub: {
    fontSize: 10,
    marginTop: 1,
  },
  scanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ea580c',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  scanBtnText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: 'bold',
  },
  scanningIndicator: {
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(234, 88, 12, 0.2)',
  },
  discoveredList: {
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(234, 88, 12, 0.2)',
    gap: 6,
  },
  discoveredHeader: {
    fontSize: 10,
    fontWeight: 'bold',
    textTransform: 'uppercase',
  },
  discoveredItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  devName: {
    fontSize: 12,
    fontWeight: 'bold',
  },
  osBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(0,0,0,0.06)',
  },
  osBadgeText: {
    fontSize: 9,
    fontWeight: 'bold',
    color: '#64748b',
  },
  devSub: {
    fontSize: 10,
    fontFamily: 'monospace',
    marginTop: 2,
  },
  selectBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.06)',
  },
  selectBadgeText: {
    fontSize: 10,
    fontWeight: 'bold',
    color: '#64748b',
  },
});
