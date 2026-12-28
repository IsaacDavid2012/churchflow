import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
} from 'react-native';
import api from '../api/client';

const TYPE_LABELS = {
  deadline_auto_promote: 'Deadline Promotion',
  whatsapp_24h_reminder: '24h WhatsApp Reminder',
  decline_auto_promote: 'Decline Replacement',
  auto_shuffle: 'Auto-Shuffle Lineup',
};

export default function ApprovalsScreen({ user, isDark }) {
  const [statusFilter, setStatusFilter] = useState('pending');
  const [approvals, setApprovals] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';

  const loadApprovals = useCallback(async () => {
    if (!isAdmin) return;
    try {
      if (statusFilter === 'audit') {
        const res = await api.getAuditTrail({ limit: 50 });
        setAuditLogs(res.logs || []);
      } else if (statusFilter === 'analytics') {
        const res = await api.getAnalyticsOverview();
        setAnalytics(res);
      } else {
        const res = await api.getApprovals(statusFilter);
        setApprovals(res.approvals || []);
        setPendingCount(res.pendingCount || 0);
      }
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to load data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [statusFilter, isAdmin]);

  const handleUndo = async (logId) => {
    setBusyId(logId);
    try {
      await api.undoAuditAction(logId);
      await loadApprovals();
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to undo action');
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    setLoading(true);
    loadApprovals();
  }, [loadApprovals]);

  const handleApprove = async (id) => {
    setBusyId(id);
    try {
      await api.approveAction(id);
      await loadApprovals();
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to approve action');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (id) => {
    setBusyId(id);
    try {
      await api.rejectAction(id, 'Rejected by Admin');
      await loadApprovals();
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to reject action');
    } finally {
      setBusyId(null);
    }
  };

  const bg = isDark ? '#0f172a' : '#f8fafc';
  const cardBg = isDark ? '#1e293b' : '#ffffff';
  const textColor = isDark ? '#f8fafc' : '#0f172a';
  const subColor = isDark ? '#94a3b8' : '#475569';
  const borderColor = isDark ? '#334155' : '#e2e8f0';

  if (!isAdmin) {
    return (
      <View style={[styles.center, { backgroundColor: bg }]}>
        <Text style={{ color: subColor }}>Admin access required.</Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: bg }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 54 }} contentContainerStyle={[styles.filterRow, { borderBottomColor: borderColor }]}>
        {['pending', 'approved', 'rejected', 'audit', 'analytics'].map((tab) => {
          const active = statusFilter === tab;
          const label =
            tab === 'pending'
              ? `Pending (${pendingCount})`
              : tab === 'audit'
              ? 'Audit & Undo'
              : tab === 'analytics'
              ? 'Analytics'
              : tab.charAt(0).toUpperCase() + tab.slice(1);
          return (
            <TouchableOpacity
              key={tab}
              onPress={() => setStatusFilter(tab)}
              style={[
                styles.filterBtn,
                active && styles.filterBtnActive,
              ]}
            >
              <Text style={[styles.filterText, active && styles.filterTextActive]}>
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#4f46e5" />
        </View>
      ) : statusFilter === 'audit' ? (
        <FlatList
          data={auditLogs}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={<Text style={{ color: subColor, textAlign: 'center', marginTop: 24 }}>No audit events.</Text>}
          renderItem={({ item }) => (
            <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
              <Text style={styles.badge}>{String(item.event_type || 'event').toUpperCase()}</Text>
              <Text style={[styles.summary, { color: textColor }]}>{item.message}</Text>
              {!item.undone_at && (
                <TouchableOpacity
                  disabled={busyId === item.id}
                  onPress={() => handleUndo(item.id)}
                  style={[styles.btn, { backgroundColor: '#d97706', marginTop: 6 }]}
                >
                  <Text style={styles.btnText}>Undo Action</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        />
      ) : statusFilter === 'analytics' ? (
        <ScrollView contentContainerStyle={styles.listContent}>
          <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
            <Text style={[styles.title, { color: textColor }]}>Team Fairness & Burnout</Text>
            {(analytics?.memberStats || analytics?.members || []).slice(0, 15).map((m, i) => (
              <Text key={m.id || i} style={[styles.summary, { color: subColor }]}>
                • {m.name}: {m.served_count ?? m.total_assignments ?? 0} served ({m.confirm_rate ?? m.confirmation_rate ?? '—'}%)
              </Text>
            ))}
          </View>
          <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
            <Text style={[styles.title, { color: textColor }]}>Top Songs</Text>
            {(analytics?.topSongs || analytics?.top_songs || []).slice(0, 15).map((s, i) => (
              <Text key={s.id || i} style={[styles.summary, { color: subColor }]}>
                • {s.title}: {s.play_count ?? s.count ?? 0}x
              </Text>
            ))}
          </View>
        </ScrollView>
      ) : (
        <FlatList
          data={approvals}
          keyExtractor={(item) => String(item.id)}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadApprovals();
              }}
            />
          }
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={{ color: subColor }}>No {statusFilter} actions.</Text>
            </View>
          }
          renderItem={({ item }) => (
            <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
              <Text style={styles.badge}>
                {TYPE_LABELS[item.action_type] || item.action_type}
              </Text>
              <Text style={[styles.title, { color: textColor }]}>{item.title}</Text>
              <Text style={[styles.summary, { color: subColor }]}>{item.summary}</Text>

              {item.status === 'pending' && (
                <View style={styles.actionsRow}>
                  <TouchableOpacity
                    disabled={busyId === item.id}
                    onPress={() => handleApprove(item.id)}
                    style={[styles.btn, styles.approveBtn]}
                  >
                    <Text style={styles.btnText}>Approve</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={busyId === item.id}
                    onPress={() => handleReject(item.id)}
                    style={[styles.btn, styles.rejectBtn]}
                  >
                    <Text style={styles.rejectText}>Reject</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  filterRow: {
    flexDirection: 'row',
    padding: 12,
    gap: 8,
    borderBottomWidth: 1,
  },
  filterBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(148,163,184,0.15)',
  },
  filterBtnActive: {
    backgroundColor: '#4f46e5',
  },
  filterText: { fontSize: 12, fontWeight: '600', color: '#64748b' },
  filterTextActive: { color: '#ffffff' },
  listContent: { padding: 12, gap: 12 },
  card: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    gap: 6,
  },
  badge: {
    alignSelf: 'flex-start',
    fontSize: 11,
    fontWeight: '700',
    color: '#4f46e5',
  },
  title: { fontSize: 15, fontWeight: '700' },
  summary: { fontSize: 13, lineHeight: 18 },
  actionsRow: { flexDirection: 'row', gap: 10, marginTop: 8 },
  btn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  approveBtn: { backgroundColor: '#059669' },
  rejectBtn: { backgroundColor: '#fee2e2' },
  btnText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  rejectText: { color: '#b91c1c', fontWeight: '700', fontSize: 13 },
});
