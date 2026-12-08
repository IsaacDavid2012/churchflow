import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../api/client';

export default function SongHistoryModal({ visible, song, onClose, onHistoryUpdated, isDark = false }) {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [marking, setMarking] = useState(false);
  const [playedKey, setPlayedKey] = useState(song?.key || 'C');
  const [setlistName, setSetlistName] = useState('Sunday Morning Service');

  useEffect(() => {
    async function fetchHistory() {
      if (!song?.id) return;
      setLoading(true);
      try {
        const res = await api.getSongHistory(song.id);
        setHistory(Array.isArray(res) ? res : []);
      } catch (err) {
        console.warn('Failed to fetch history:', err.message);
      } finally {
        setLoading(false);
      }
    }
    if (visible && song?.id) {
      fetchHistory();
    }
  }, [visible, song?.id]);

  async function handleMarkSung() {
    if (!song?.id) return;
    setMarking(true);
    try {
      await api.addSongHistory(song.id, {
        playedKey,
        setlistName,
        playedAt: new Date().toISOString(),
      });
      const res = await api.getSongHistory(song.id);
      setHistory(Array.isArray(res) ? res : []);
      Alert.alert('Recorded', `Marked "${song.title}" as sung today!`);
      if (onHistoryUpdated) onHistoryUpdated();
    } catch (err) {
      Alert.alert('Failed', err.message);
    } finally {
      setMarking(false);
    }
  }

  if (!visible || !song) return null;

  // Calculate fatigue
  let daysSinceLastSung = null;
  let isFatigued = false;
  if (history.length > 0) {
    const lastDate = new Date(history[0].played_at);
    const diffTime = Math.abs(new Date() - lastDate);
    daysSinceLastSung = Math.floor(diffTime / (1000 * 60 * 60 * 24));
    isFatigued = daysSinceLastSung < 14;
  }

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
                <Ionicons name="time" size={18} color="#6366f1" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.title, { color: text }]} numberOfLines={1}>{song.title}</Text>
                <Text style={[styles.subtitle, { color: subText }]}>Song History & Fatigue</Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color={subText} />
            </TouchableOpacity>
          </View>

          {/* Body */}
          <View style={styles.body}>
            {/* Stats Row */}
            <View style={styles.statsRow}>
              <View style={[styles.statBox, { backgroundColor: cardBg, borderColor: border }]}>
                <Text style={[styles.statLabel, { color: subText }]}>Times Sung</Text>
                <Text style={[styles.statVal, { color: text }]}>{history.length}</Text>
              </View>
              <View style={[styles.statBox, { backgroundColor: cardBg, borderColor: border }]}>
                <Text style={[styles.statLabel, { color: subText }]}>Last Sung</Text>
                <Text style={[styles.statVal, { color: text }]}>
                  {daysSinceLastSung === null ? 'Never' : daysSinceLastSung === 0 ? 'Today' : `${daysSinceLastSung}d ago`}
                </Text>
              </View>
              <View style={[styles.statBox, { backgroundColor: cardBg, borderColor: border }]}>
                <Text style={[styles.statLabel, { color: subText }]}>Last Key</Text>
                <Text style={[styles.statVal, { color: '#f59e0b' }]}>{history[0]?.played_key || song.key || 'C'}</Text>
              </View>
            </View>

            {/* Fatigue Banner */}
            {isFatigued && (
              <View style={styles.fatigueBox}>
                <Ionicons name="warning-outline" size={16} color="#d97706" />
                <Text style={styles.fatigueText}>
                  Sung recently ({daysSinceLastSung} days ago). Consider rotating songs.
                </Text>
              </View>
            )}

            {/* Mark Sung Action */}
            <View style={[styles.markBox, { backgroundColor: 'rgba(99, 102, 241, 0.08)', borderColor: 'rgba(99, 102, 241, 0.25)' }]}>
              <Text style={styles.markTitle}>Mark Sung Live Today</Text>
              <View style={styles.markInputRow}>
                <TextInput
                  value={setlistName}
                  onChangeText={setSetlistName}
                  placeholder="Service..."
                  placeholderTextColor={subText}
                  style={[styles.serviceInput, { backgroundColor: bg, borderColor: border, color: text }]}
                />
                <TextInput
                  value={playedKey}
                  onChangeText={setPlayedKey}
                  placeholder="Key"
                  placeholderTextColor={subText}
                  style={[styles.keyInput, { backgroundColor: bg, borderColor: border, color: text }]}
                />
                <TouchableOpacity
                  onPress={handleMarkSung}
                  disabled={marking}
                  style={styles.markBtn}
                >
                  {marking ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <Ionicons name="checkmark" size={16} color="#ffffff" />
                  )}
                </TouchableOpacity>
              </View>
            </View>

            {/* Timeline */}
            <Text style={[styles.historyHeading, { color: subText }]}>Service History Log</Text>
            <ScrollView style={styles.timelineScroll} nestedScrollEnabled>
              {loading ? (
                <ActivityIndicator size="small" color="#6366f1" style={{ marginVertical: 16 }} />
              ) : history.length === 0 ? (
                <Text style={[styles.emptyHistory, { color: subText }]}>No service plays recorded yet.</Text>
              ) : (
                history.map((item, idx) => (
                  <View key={item.id || idx} style={[styles.timelineItem, { backgroundColor: cardBg, borderColor: border }]}>
                    <View style={styles.itemKeyBox}>
                      <Text style={styles.itemKeyText}>{item.played_key || 'C'}</Text>
                    </View>
                    <View style={{ flex: 1, paddingHorizontal: 8 }}>
                      <Text style={[styles.itemServiceName, { color: text }]} numberOfLines={1}>
                        {item.setlist_name || 'Live Service'}
                      </Text>
                      <Text style={[styles.itemDate, { color: subText }]}>
                        {new Date(item.played_at).toLocaleDateString()}
                      </Text>
                    </View>
                    <Text style={[styles.itemSource, { color: subText }]}>{item.source || 'setlist'}</Text>
                  </View>
                ))
              )}
            </ScrollView>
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
    maxHeight: '80%',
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
    flex: 1,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(99, 102, 241, 0.15)',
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
  statsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  statBox: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  statLabel: {
    fontSize: 10,
    fontWeight: '600',
  },
  statVal: {
    fontSize: 14,
    fontWeight: 'bold',
    marginTop: 2,
  },
  fatigueBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
  },
  fatigueText: {
    fontSize: 11,
    color: '#d97706',
    flex: 1,
  },
  markBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 6,
  },
  markTitle: {
    fontSize: 11,
    fontWeight: 'bold',
    color: '#6366f1',
  },
  markInputRow: {
    flexDirection: 'row',
    gap: 6,
  },
  serviceInput: {
    flex: 1,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 8,
    fontSize: 11,
  },
  keyInput: {
    width: 44,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    textAlign: 'center',
    fontWeight: 'bold',
    fontSize: 11,
  },
  markBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#6366f1',
    justifyContent: 'center',
    alignItems: 'center',
  },
  historyHeading: {
    fontSize: 11,
    fontWeight: 'bold',
    textTransform: 'uppercase',
  },
  timelineScroll: {
    maxHeight: 140,
  },
  emptyHistory: {
    fontSize: 11,
    fontStyle: 'italic',
    textAlign: 'center',
    marginVertical: 10,
  },
  timelineItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 8,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 6,
  },
  itemKeyBox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  itemKeyText: {
    fontSize: 10,
    fontWeight: 'bold',
    color: '#d97706',
  },
  itemServiceName: {
    fontSize: 11,
    fontWeight: '600',
  },
  itemDate: {
    fontSize: 9,
  },
  itemSource: {
    fontSize: 9,
    textTransform: 'uppercase',
  },
});
