import React, { useState, useEffect, useCallback } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  StyleSheet,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../api/client';

export default function BlackoutsModal({ visible, person, onClose, isDark = false }) {
  const [blackouts, setBlackouts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const loadBlackouts = useCallback(async () => {
    if (!person?.id || !visible) return;
    setLoading(true);
    try {
      const res = await api.getBlackouts(person.id);
      setBlackouts(res.blackouts || []);
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to load blackout dates');
    } finally {
      setLoading(false);
    }
  }, [person?.id, visible]);

  useEffect(() => {
    loadBlackouts();
  }, [loadBlackouts]);

  const handleAdd = async () => {
    if (!startDate.trim()) {
      Alert.alert('Validation', 'Please enter a start date (YYYY-MM-DD).');
      return;
    }
    setSaving(true);
    try {
      await api.createBlackout(person.id, {
        start_date: startDate.trim(),
        end_date: (endDate || startDate).trim(),
        recurrence_rule: 'none',
        reason: reason.trim(),
      });
      setStartDate('');
      setEndDate('');
      setReason('');
      await loadBlackouts();
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to save blackout date');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (blackoutId) => {
    try {
      await api.deleteBlackout(person.id, blackoutId);
      await loadBlackouts();
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to remove blackout date');
    }
  };

  const bg = isDark ? '#0f172a' : '#ffffff';
  const cardBg = isDark ? '#1e293b' : '#f8fafc';
  const textColor = isDark ? '#f8fafc' : '#0f172a';
  const subColor = isDark ? '#94a3b8' : '#64748b';
  const borderColor = isDark ? '#334155' : '#e2e8f0';

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={[styles.sheet, { backgroundColor: bg, borderColor }]}>
          <View style={[styles.header, { borderBottomColor: borderColor }]}>
            <View>
              <Text style={[styles.title, { color: textColor }]}>Blackout Dates</Text>
              <Text style={[styles.subtitle, { color: subColor }]}>{person?.name || ''}</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color={subColor} />
            </TouchableOpacity>
          </View>

          <View style={[styles.form, { backgroundColor: cardBg, borderColor }]}>
            <TextInput
              value={startDate}
              onChangeText={setStartDate}
              placeholder="Start Date (YYYY-MM-DD)"
              placeholderTextColor={subColor}
              style={[styles.input, { color: textColor, borderColor }]}
            />
            <TextInput
              value={endDate}
              onChangeText={setEndDate}
              placeholder="End Date (optional, YYYY-MM-DD)"
              placeholderTextColor={subColor}
              style={[styles.input, { color: textColor, borderColor }]}
            />
            <TextInput
              value={reason}
              onChangeText={setReason}
              placeholder="Reason (e.g. Travelling)"
              placeholderTextColor={subColor}
              style={[styles.input, { color: textColor, borderColor }]}
            />
            <TouchableOpacity
              onPress={handleAdd}
              disabled={saving}
              style={[styles.addBtn, saving && { opacity: 0.6 }]}
            >
              <Text style={styles.addBtnText}>{saving ? 'Saving...' : 'Add Blackout Date'}</Text>
            </TouchableOpacity>
          </View>

          {loading ? (
            <ActivityIndicator size="small" color="#e11d48" style={{ marginVertical: 20 }} />
          ) : (
            <FlatList
              data={blackouts}
              keyExtractor={(item) => String(item.id)}
              style={{ maxHeight: 260 }}
              ListEmptyComponent={
                <Text style={[styles.empty, { color: subColor }]}>No blackout dates recorded.</Text>
              }
              renderItem={({ item }) => (
                <View style={[styles.row, { borderBottomColor: borderColor }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.dateText, { color: textColor }]}>
                      {String(item.start_date).slice(0, 10)}
                      {item.end_date && String(item.end_date).slice(0, 10) !== String(item.start_date).slice(0, 10)
                        ? ` → ${String(item.end_date).slice(0, 10)}`
                        : ''}
                    </Text>
                    <Text style={[styles.reasonText, { color: subColor }]}>
                      {item.reason || 'Unavailable'}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => handleDelete(item.id)} style={{ padding: 6 }}>
                    <Ionicons name="trash-outline" size={18} color="#e11d48" />
                  </TouchableOpacity>
                </View>
              )}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, padding: 16, maxHeight: '85%' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 12, borderBottomWidth: 1 },
  title: { fontSize: 16, fontWeight: '800' },
  subtitle: { fontSize: 12, marginTop: 2 },
  closeBtn: { padding: 4 },
  form: { marginTop: 12, padding: 12, borderRadius: 12, borderWidth: 1, gap: 8 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13 },
  addBtn: { backgroundColor: '#e11d48', borderRadius: 8, paddingVertical: 10, alignItems: 'center' },
  addBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  empty: { textAlign: 'center', paddingVertical: 20, fontSize: 12 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1 },
  dateText: { fontSize: 13, fontWeight: '700' },
  reasonText: { fontSize: 12, marginTop: 2 },
});
