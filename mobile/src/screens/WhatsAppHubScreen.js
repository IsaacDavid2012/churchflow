import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../api/client';

export function isIsaacAdmin(user) {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase();
  if (role !== 'admin') return false;
  const username = String(user.username || '').trim().toLowerCase();
  const name = String(user.name || '').trim().toLowerCase();
  return username === 'isaac' || name === 'isaac';
}

export default function WhatsAppHubScreen({ user, isDark }) {
  const [gatewayStatus, setGatewayStatus] = useState({ ready: false });
  const [conversations, setConversations] = useState([]);
  const [selectedChat, setSelectedChat] = useState(null);
  const [messages, setMessages] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  const authorized = isIsaacAdmin(user);

  const colors = {
    bg: isDark ? '#090d16' : '#f8fafc',
    card: isDark ? '#0f172a' : '#ffffff',
    border: isDark ? '#1e293b' : '#e2e8f0',
    text: isDark ? '#f8fafc' : '#0f172a',
    subText: isDark ? '#94a3b8' : '#64748b',
    emerald: '#16a34a',
  };

  useEffect(() => {
    if (!authorized) return;
    loadConversations(true);
    const interval = setInterval(() => loadConversations(false), 4000);
    return () => clearInterval(interval);
  }, [authorized]);

  useEffect(() => {
    if (!authorized || !selectedChat?.jid) return;
    loadMessages(selectedChat.jid);
    const interval = setInterval(() => loadMessages(selectedChat.jid), 3000);
    return () => clearInterval(interval);
  }, [authorized, selectedChat?.jid]);

  async function loadConversations(showSpinner = false) {
    if (showSpinner) setLoading(true);
    try {
      const [statusRes, convRes] = await Promise.all([
        api.getWhatsAppHubStatus().catch(() => ({ ready: false })),
        api.getWhatsAppConversations().catch(() => ({ conversations: [] })),
      ]);
      setGatewayStatus(statusRes || { ready: false });
      setConversations(convRes?.conversations || []);
    } catch (_) {
    } finally {
      if (showSpinner) setLoading(false);
    }
  }

  async function loadMessages(jid) {
    try {
      const res = await api.getWhatsAppMessages(jid);
      setMessages(res?.messages || []);
    } catch (_) {}
  }

  async function handleSend() {
    if (!inputText.trim() || !selectedChat) return;
    const text = inputText.trim();
    setInputText('');
    setSending(true);
    try {
      await api.sendWhatsAppDirectMessage({
        to: selectedChat.jid,
        musician_id: selectedChat.musicianId || null,
        text,
        service_id: selectedChat.upcomingAssignment?.serviceId || null,
        position_id: selectedChat.upcomingAssignment?.positionId || null,
      });
      await loadMessages(selectedChat.jid);
    } catch (err) {
      Alert.alert('WhatsApp Error', err.message || 'Failed to send WhatsApp message');
    } finally {
      setSending(false);
    }
  }

  function fillInviteTemplate() {
    if (!selectedChat) return;
    const asg = selectedChat.upcomingAssignment;
    const sType = asg?.serviceType || 'Sunday Celebration';
    const sDate = asg?.serviceDate || 'this Sunday';
    const sTime = asg?.serviceTime || '10:00 AM';
    const posName = asg?.positionName || (selectedChat.roles && selectedChat.roles[0]) || 'Team Member';
    setInputText(
      `🕊️ *ChurchFlow Sunday Roster Alert*\n\nHi *${selectedChat.name}*, you have been scheduled to serve for:\n🗓️ *${sType}*\n⏰ *${sDate} at ${sTime}*\n🎸 Role: *${posName}*\n\n👉 *Please reply directly to this message with:*\n✅ *YES* — to confirm you can serve\n❌ *NO* — if you cannot make it`
    );
  }

  if (!authorized) {
    return (
      <View style={[styles.center, { backgroundColor: colors.bg, padding: 24 }]}>
        <Ionicons name="shield-half-outline" size={44} color="#e11d48" />
        <Text style={[styles.restrictedTitle, { color: colors.text }]}>
          Restricted to Admin User Isaac
        </Text>
        <Text style={[styles.restrictedSub, { color: colors.subText }]}>
          The In-App WhatsApp Messenger Hub is accessible only to Admin user Isaac.
        </Text>
      </View>
    );
  }

  if (selectedChat) {
    return (
      <KeyboardAvoidingView
        style={[styles.flex, { backgroundColor: colors.bg }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Chat Thread Header */}
        <View style={[styles.chatHeader, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <TouchableOpacity onPress={() => setSelectedChat(null)} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={20} color={colors.text} />
          </TouchableOpacity>
          <View style={styles.flex}>
            <Text style={[styles.chatTitle, { color: colors.text }]} numberOfLines={1}>
              {selectedChat.name}
            </Text>
            <Text style={[styles.chatSub, { color: colors.subText }]} numberOfLines={1}>
              {selectedChat.phone || selectedChat.jid}
            </Text>
          </View>
          {!selectedChat.isGroup && (
            <TouchableOpacity style={styles.templateBtn} onPress={fillInviteTemplate}>
              <Text style={styles.templateBtnText}>+ Invite YES/NO</Text>
            </TouchableOpacity>
          )}
        </View>

        <FlatList
          data={messages}
          keyExtractor={(item, idx) => String(item.id || idx)}
          contentContainerStyle={{ padding: 14, gap: 8 }}
          renderItem={({ item }) => {
            const isOut = item.direction === 'outbound';
            return (
              <View
                style={[
                  styles.bubble,
                  isOut
                    ? { alignSelf: 'flex-end', backgroundColor: isDark ? '#065f46' : '#dcfce7' }
                    : { alignSelf: 'flex-start', backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1 },
                ]}
              >
                <Text style={[styles.bubbleText, { color: colors.text }]}>{item.body}</Text>
              </View>
            );
          }}
        />

        <View style={[styles.composerRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <TextInput
            value={inputText}
            onChangeText={setInputText}
            placeholder={`Message ${selectedChat.name} on WhatsApp...`}
            placeholderTextColor={colors.subText}
            multiline
            style={[styles.composerInput, { color: colors.text, borderColor: colors.border }]}
          />
          <TouchableOpacity
            style={[styles.sendBtn, { opacity: sending || !inputText.trim() ? 0.5 : 1 }]}
            disabled={sending || !inputText.trim()}
            onPress={handleSend}
          >
            <Ionicons name="send" size={18} color="#fff" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    );
  }

  const filtered = conversations.filter((c) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      String(c.name || '').toLowerCase().includes(q) ||
      String(c.phone || '').toLowerCase().includes(q)
    );
  });

  return (
    <View style={[styles.flex, { backgroundColor: colors.bg }]}>
      <View style={[styles.topBanner, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={styles.bannerRow}>
          <Ionicons name="logo-whatsapp" size={22} color="#16a34a" />
          <Text style={[styles.bannerTitle, { color: colors.text }]}>WhatsApp Messenger Hub</Text>
          <View
            style={[
              styles.statusPill,
              { backgroundColor: gatewayStatus.ready ? '#dcfce7' : '#fef3c7' },
            ]}
          >
            <Text
              style={{
                fontSize: 10,
                fontWeight: '700',
                color: gatewayStatus.ready ? '#15803d' : '#b45309',
              }}
            >
              {gatewayStatus.ready ? 'ONLINE' : 'OFFLINE'}
            </Text>
          </View>
        </View>
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search church directory or WhatsApp chats..."
          placeholderTextColor={colors.subText}
          style={[styles.searchInput, { color: colors.text, borderColor: colors.border }]}
        />
      </View>

      {loading && conversations.length === 0 ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#16a34a" />
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.jid}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.convRow, { backgroundColor: colors.card, borderColor: colors.border }]}
              onPress={() => setSelectedChat(item)}
            >
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>
                  {String(item.name || '?').slice(0, 2).toUpperCase()}
                </Text>
              </View>
              <View style={styles.flex}>
                <Text style={[styles.convName, { color: colors.text }]}>{item.name}</Text>
                {item.phone ? (
                  <Text style={[styles.convPhone, { color: colors.subText }]}>{item.phone}</Text>
                ) : null}
                {item.lastMessage?.body ? (
                  <Text style={[styles.convPreview, { color: colors.subText }]} numberOfLines={1}>
                    {item.lastMessage.body}
                  </Text>
                ) : null}
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.subText} />
            </TouchableOpacity>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  restrictedTitle: { fontSize: 16, fontWeight: '700', marginTop: 12 },
  restrictedSub: { fontSize: 12, textAlign: 'center', marginTop: 6 },
  topBanner: { padding: 14, borderBottomWidth: 1 },
  bannerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  bannerTitle: { fontSize: 16, fontWeight: '800', flex: 1 },
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12 },
  searchInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 13 },
  convRow: { flexDirection: 'row', alignItems: 'center', padding: 14, borderBottomWidth: 1, gap: 12 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#dcfce7', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#15803d', fontWeight: '700', fontSize: 13 },
  convName: { fontSize: 14, fontWeight: '700' },
  convPhone: { fontSize: 11, marginTop: 1 },
  convPreview: { fontSize: 12, marginTop: 3 },
  chatHeader: { flexDirection: 'row', alignItems: 'center', padding: 12, borderBottomWidth: 1, gap: 10 },
  backBtn: { padding: 4 },
  chatTitle: { fontSize: 15, fontWeight: '700' },
  chatSub: { fontSize: 11 },
  templateBtn: { backgroundColor: '#16a34a', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  templateBtnText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  bubble: { maxWidth: '80%', padding: 10, borderRadius: 14 },
  bubbleText: { fontSize: 13, lineHeight: 18 },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', padding: 10, borderTopWidth: 1, gap: 8 },
  composerInput: { flex: 1, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, fontSize: 13, maxHeight: 100 },
  sendBtn: { backgroundColor: '#16a34a', width: 40, height: 40, borderRadius: 20, justifyContent: 'center', alignItems: 'center' },
});
