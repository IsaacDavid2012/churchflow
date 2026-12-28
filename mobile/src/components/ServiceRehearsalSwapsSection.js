import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../api/client';

export default function ServiceRehearsalSwapsSection({
  serviceId,
  serviceDate,
  slots = [],
  musicians = [],
  user,
  canEdit,
  isDark = false,
}) {
  const [rehearsal, setRehearsal] = useState(null);
  const [rehearsalDate, setRehearsalDate] = useState(serviceDate ? String(serviceDate).slice(0, 10) : '');
  const [callTime, setCallTime] = useState('08:30 AM');
  const [location, setLocation] = useState('Main Sanctuary');
  const [swaps, setSwaps] = useState([]);
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(async () => {
    if (!serviceId) return;
    try {
      const [rehRes, swapRes] = await Promise.all([
        api.getServiceRehearsal(serviceId).catch(() => ({ rehearsal: null })),
        api.getServiceSwaps(serviceId).catch(() => ({ swaps: [] })),
      ]);
      if (rehRes?.rehearsal) {
        setRehearsal(rehRes.rehearsal);
        setRehearsalDate(String(rehRes.rehearsal.rehearsal_date || serviceDate || '').slice(0, 10));
        setCallTime(rehRes.rehearsal.call_time || '08:30 AM');
        setLocation(rehRes.rehearsal.location || 'Main Sanctuary');
      }
      setSwaps(swapRes?.swaps || []);
    } catch (_) {}
  }, [serviceId, serviceDate]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const myMusician = musicians.find((m) => m.user_id && user?.id && String(m.user_id) === String(user.id));

  const handleSaveRehearsal = async () => {
    if (!rehearsalDate.trim() || !callTime.trim()) {
      Alert.alert('Validation', 'Date and call time are required.');
      return;
    }
    setBusy(true);
    try {
      await api.saveServiceRehearsal(serviceId, {
        rehearsal_date: rehearsalDate.trim(),
        call_time: callTime.trim(),
        location: location.trim() || 'Main Sanctuary',
      });
      Alert.alert('Saved', 'Rehearsal schedule updated.');
      await loadData();
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to save rehearsal');
    } finally {
      setBusy(false);
    }
  };

  const handleRsvp = async (status) => {
    if (!myMusician?.id) {
      Alert.alert('Info', 'Your account is not linked to a musician profile.');
      return;
    }
    setBusy(true);
    try {
      await api.rsvpRehearsal(serviceId, { musician_id: myMusician.id, status });
      Alert.alert('Updated', `Rehearsal RSVP marked as ${status}.`);
      await loadData();
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to update RSVP');
    } finally {
      setBusy(false);
    }
  };

  const handleRespondSwap = async (swap, accept) => {
    setBusy(true);
    try {
      await api.respondToSwap(swap.id, {
        responder_musician_id: swap.target_musician_id,
        accept,
      });
      await loadData();
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to respond to swap');
    } finally {
      setBusy(false);
    }
  };

  const cardBg = isDark ? '#1e293b' : '#ffffff';
  const textColor = isDark ? '#f8fafc' : '#0f172a';
  const subColor = isDark ? '#94a3b8' : '#64748b';
  const borderColor = isDark ? '#334155' : '#e2e8f0';

  return (
    <View style={styles.wrap}>
      {/* Rehearsal Card */}
      <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
        <View style={styles.cardHeader}>
          <Ionicons name="time-outline" size={16} color="#4f46e5" />
          <Text style={[styles.cardTitle, { color: textColor }]}>Rehearsal & Soundcheck</Text>
        </View>

        {canEdit ? (
          <View style={styles.form}>
            <TextInput
              value={rehearsalDate}
              onChangeText={setRehearsalDate}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={subColor}
              style={[styles.input, { color: textColor, borderColor }]}
            />
            <TextInput
              value={callTime}
              onChangeText={setCallTime}
              placeholder="Call Time (e.g. 08:30 AM)"
              placeholderTextColor={subColor}
              style={[styles.input, { color: textColor, borderColor }]}
            />
            <TextInput
              value={location}
              onChangeText={setLocation}
              placeholder="Location"
              placeholderTextColor={subColor}
              style={[styles.input, { color: textColor, borderColor }]}
            />
            <TouchableOpacity onPress={handleSaveRehearsal} disabled={busy} style={styles.saveBtn}>
              <Text style={styles.saveBtnText}>Save Rehearsal</Text>
            </TouchableOpacity>
          </View>
        ) : rehearsal ? (
          <Text style={[styles.infoText, { color: subColor }]}>
            {String(rehearsal.rehearsal_date).slice(0, 10)} at {rehearsal.call_time} · {rehearsal.location || 'Main Sanctuary'}
          </Text>
        ) : (
          <Text style={[styles.infoText, { color: subColor }]}>No rehearsal scheduled yet.</Text>
        )}

        {rehearsal && myMusician && (
          <View style={styles.rsvpRow}>
            <TouchableOpacity onPress={() => handleRsvp('attending')} disabled={busy} style={styles.yesBtn}>
              <Text style={styles.yesBtnText}>Attending Rehearsal</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => handleRsvp('absent')} disabled={busy} style={[styles.noBtn, { borderColor }]}>
              <Text style={[styles.noBtnText, { color: textColor }]}>Can&apos;t Make It</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Peer Swaps Card */}
      <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
        <View style={styles.cardHeader}>
          <Ionicons name="swap-horizontal-outline" size={16} color="#d97706" />
          <Text style={[styles.cardTitle, { color: textColor }]}>Peer Swap Requests ({swaps.length})</Text>
        </View>
        {swaps.length === 0 ? (
          <Text style={[styles.infoText, { color: subColor }]}>
            No active swap requests. Reply SWAP on WhatsApp or use Web to initiate.
          </Text>
        ) : (
          swaps.map((s) => (
            <View key={s.id} style={[styles.swapRow, { borderTopColor: borderColor }]}>
              <Text style={[styles.swapText, { color: textColor }]}>
                {s.requester_name || 'Member'} → {s.target_name || 'Teammate'} ({s.status})
              </Text>
              {s.status === 'pending' && (
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TouchableOpacity onPress={() => handleRespondSwap(s, true)} style={styles.acceptMini}>
                    <Text style={styles.miniBtnText}>Accept</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => handleRespondSwap(s, false)} style={styles.declineMini}>
                    <Text style={styles.miniBtnText}>Decline</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ))
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12, marginTop: 12 },
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 8 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 14, fontWeight: '800' },
  form: { gap: 8, marginTop: 4 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, fontSize: 13 },
  saveBtn: { backgroundColor: '#4f46e5', borderRadius: 8, paddingVertical: 9, alignItems: 'center' },
  saveBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  infoText: { fontSize: 12 },
  rsvpRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  yesBtn: { flex: 1, backgroundColor: '#059669', borderRadius: 8, paddingVertical: 8, alignItems: 'center' },
  yesBtnText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  noBtn: { flex: 1, borderWidth: 1, borderRadius: 8, paddingVertical: 8, alignItems: 'center' },
  noBtnText: { fontWeight: '700', fontSize: 12 },
  swapRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, borderTopWidth: 1 },
  swapText: { fontSize: 12, flex: 1 },
  acceptMini: { backgroundColor: '#059669', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  declineMini: { backgroundColor: '#dc2626', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  miniBtnText: { color: '#fff', fontSize: 11, fontWeight: '700' },
});
