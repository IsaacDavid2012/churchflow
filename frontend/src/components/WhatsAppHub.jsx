import React, { useState, useEffect, useRef } from 'react';
import {
  MessageCircle,
  Send,
  Search,
  RefreshCw,
  CheckCheck,
  Clock,
  AlertCircle,
  Phone,
  Users,
  Calendar,
  Sparkles,
  ShieldAlert,
  Radio,
  QrCode,
  ChevronLeft,
} from 'lucide-react';
import { api } from '../api';

export function isIsaacAdmin(user) {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase();
  if (role !== 'admin') return false;
  const username = String(user.username || '').trim().toLowerCase();
  const name = String(user.name || '').trim().toLowerCase();
  return username === 'isaac' || name === 'isaac';
}

export default function WhatsAppHub({ currentUser, services = [], initialContact = null }) {
  const [gatewayStatus, setGatewayStatus] = useState({ ready: false, account: null, qr_image: null });
  const [conversations, setConversations] = useState([]);
  const [selectedChat, setSelectedChat] = useState(null);
  const [messages, setMessages] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'directory' | 'pending' | 'groups'
  const [inputText, setInputText] = useState('');
  const [loadingChats, setLoadingChats] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [showQrModal, setShowQrModal] = useState(false);

  const messagesEndRef = useRef(null);
  const authorized = isIsaacAdmin(currentUser);

  useEffect(() => {
    if (!authorized) return;
    loadHubData(true);
    const interval = setInterval(() => {
      loadHubData(false);
    }, 4000);
    return () => clearInterval(interval);
  }, [authorized]);

  useEffect(() => {
    if (!authorized || !selectedChat?.jid) return;
    loadMessages(selectedChat.jid, true);
    const msgInterval = setInterval(() => {
      loadMessages(selectedChat.jid, false);
    }, 3000);
    return () => clearInterval(msgInterval);
  }, [authorized, selectedChat?.jid]);

  useEffect(() => {
    if (initialContact && conversations.length > 0) {
      const target = conversations.find(
        (c) =>
          (initialContact.musicianId && c.musicianId === initialContact.musicianId) ||
          (initialContact.phone && c.phone === initialContact.phone) ||
          (initialContact.jid && c.jid === initialContact.jid)
      );
      if (target) {
        setSelectedChat(target);
      }
    }
  }, [initialContact, conversations.length]);

  async function loadHubData(showSpinner = false) {
    if (showSpinner) setLoadingChats(true);
    try {
      const [statusRes, convRes] = await Promise.all([
        api.getWhatsAppHubStatus().catch(() => ({ ready: false })),
        api.getWhatsAppConversations().catch(() => ({ conversations: [] })),
      ]);
      setGatewayStatus(statusRes || { ready: false });
      const list = convRes?.conversations || [];
      setConversations(list);

      if (!selectedChat && list.length > 0 && !initialContact) {
        setSelectedChat(list[0]);
      } else if (selectedChat) {
        const updated = list.find((c) => c.jid === selectedChat.jid);
        if (updated) {
          setSelectedChat((prev) => ({ ...prev, ...updated }));
        }
      }
    } catch (err) {
      if (showSpinner) setError(err.message || 'Failed to load WhatsApp conversations');
    } finally {
      if (showSpinner) setLoadingChats(false);
    }
  }

  async function loadMessages(jid, scrollOnLoad = false) {
    if (scrollOnLoad) setLoadingMessages(true);
    try {
      const res = await api.getWhatsAppMessages(jid);
      setMessages(res?.messages || []);
      if (scrollOnLoad) {
        setTimeout(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 100);
      }
    } catch (err) {
      // Keep current messages on transient poll error
    } finally {
      if (scrollOnLoad) setLoadingMessages(false);
    }
  }

  async function handleSendMessage(e, overrideText = null, messageType = 'chat') {
    if (e) e.preventDefault();
    const textToSend = overrideText !== null ? overrideText : inputText;
    if (!textToSend.trim() || !selectedChat) return;

    setSending(true);
    setError('');
    const optimisticMsg = {
      id: `temp-${Date.now()}`,
      chat_jid: selectedChat.jid,
      direction: 'outbound',
      message_type: messageType,
      body: textToSend.trim(),
      status: 'sending',
      timestamp: Date.now(),
    };
    setMessages((prev) => [...prev, optimisticMsg]);
    if (overrideText === null) setInputText('');

    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 50);

    try {
      await api.sendWhatsAppDirectMessage({
        to: selectedChat.jid,
        musician_id: selectedChat.musicianId || null,
        text: textToSend.trim(),
        service_id: selectedChat.upcomingAssignment?.serviceId || null,
        position_id: selectedChat.upcomingAssignment?.positionId || null,
        message_type: messageType,
      });
      await loadMessages(selectedChat.jid, true);
      await loadHubData(false);
    } catch (err) {
      setError(err.message || 'Failed to send WhatsApp message');
    } finally {
      setSending(false);
    }
  }

  function applyQuickTemplate(type) {
    if (!selectedChat) return;
    const name = selectedChat.name || 'there';
    const asg = selectedChat.upcomingAssignment;
    const nextService = services[0];
    const sType = asg?.serviceType || nextService?.service_type || 'Sunday Celebration';
    const sDate = asg?.serviceDate || nextService?.service_date || 'this Sunday';
    const sTime = asg?.serviceTime || nextService?.service_time || '10:00 AM';
    const posName = asg?.positionName || (selectedChat.roles && selectedChat.roles[0]) || 'Team Member';

    if (type === 'rsvp_invite') {
      const msg = `🕊️ *ChurchFlow Sunday Roster Alert*\n\nHi *${name}*, you have been scheduled to serve for:\n🗓️ *${sType}*\n⏰ *${sDate} at ${sTime}*\n🎸 Role: *${posName}*\n\n👉 *Please reply directly to this message with:*\n✅ *YES* — to confirm you can serve\n❌ *NO* — if you cannot make it`;
      setInputText(msg);
    } else if (type === 'schedule_change') {
      const msg = `🔄 *ChurchFlow Schedule Update*\n\nHi *${name}*, we updated the serving lineup for *${sType}* (*${sDate} at ${sTime}*).\n🎸 Your updated role: *${posName}*\n\n👉 *Please reply directly to this message with:*\n✅ *YES* — to confirm you can serve\n❌ *NO* — if you cannot make it`;
      setInputText(msg);
    } else if (type === 'reminder') {
      const msg = `⏰ *Friendly Serving Reminder*\n\nHi *${name}*, just checking in for *${sType}* on *${sDate}* (*${posName}*).\n\nPlease reply *YES* to confirm or *NO* if you cannot make it. Thank you! 🙏`;
      setInputText(msg);
    }
  }

  if (!authorized) {
    return (
      <div className="p-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl text-center space-y-3 max-w-md mx-auto my-12">
        <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto" />
        <h3 className="text-base font-bold text-slate-900 dark:text-white">
          Restricted to Admin User Isaac
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          The In-App WhatsApp Messenger Hub is strictly accessible only to Admin user Isaac.
        </p>
      </div>
    );
  }

  const filteredConversations = conversations.filter((c) => {
    if (filterMode === 'directory' && !c.isChurchMember) return false;
    if (filterMode === 'groups' && !c.isGroup) return false;
    if (filterMode === 'pending' && c.upcomingAssignment?.status !== 'pending' && c.upcomingAssignment?.status !== 'promoted') {
      return false;
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      String(c.name || '').toLowerCase().includes(q) ||
      String(c.phone || '').toLowerCase().includes(q) ||
      String(c.ministry || '').toLowerCase().includes(q) ||
      (c.roles || []).some((r) => String(r).toLowerCase().includes(q)) ||
      String(c.lastMessage?.body || '').toLowerCase().includes(q)
    );
  });

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  function renderAssignmentBadge(asg) {
    if (!asg) return null;
    const st = asg.status;
    if (st === 'confirmed') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
          ✓ {asg.positionName} ({asg.serviceDate})
        </span>
      );
    }
    if (st === 'declined') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
          ✕ Declined {asg.positionName}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
        ⏳ Pending {asg.positionName} ({asg.serviceDate})
      </span>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Status Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-600 flex items-center justify-center text-white shadow-md shadow-emerald-600/20">
            <MessageCircle className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-black text-slate-900 dark:text-white">
                WhatsApp Messenger Hub
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/30">
                Isaac Admin Exclusive
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Direct two-way WhatsApp messaging & live YES / NO roster auto-confirmations
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <div
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border ${
              gatewayStatus.ready
                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
                : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800'
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${gatewayStatus.ready ? 'text-emerald-500 animate-pulse' : 'text-amber-500'}`} />
            <span>
              {gatewayStatus.ready
                ? `WhatsApp Connected${gatewayStatus.pushname ? ` (${gatewayStatus.pushname})` : ''}`
                : 'Gateway Disconnected'}
            </span>
          </div>

          {!gatewayStatus.ready && gatewayStatus.qr_image && (
            <button
              type="button"
              onClick={() => setShowQrModal(true)}
              className="px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>Scan QR</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => loadHubData(true)}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
            title="Refresh WhatsApp Inbox"
          >
            <RefreshCw className={`w-4 h-4 ${loadingChats ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Split-Screen WhatsApp Interface */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden flex flex-col md:flex-row h-[72vh] min-h-[540px]">
        {/* LEFT SIDEBAR: Contacts & Chat Threads */}
        <div className="w-full md:w-80 lg:w-96 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 flex flex-col shrink-0 h-64 md:h-full">
          {/* Search & Filters */}
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/60 dark:bg-slate-950/40">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search people, phones, or chats..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
              {[
                { id: 'all', label: 'All Chats' },
                { id: 'directory', label: 'Church People' },
                { id: 'pending', label: 'Pending RSVP' },
                { id: 'groups', label: 'Groups' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer ${
                    filterMode === tab.id
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-300/70'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Chat List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
            {loadingChats && conversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">Loading WhatsApp directory & chats...</div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No matching contacts or WhatsApp threads found.
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isSelected = selectedChat?.jid === conv.jid;
                return (
                  <button
                    key={conv.jid}
                    type="button"
                    onClick={() => setSelectedChat(conv)}
                    className={`w-full p-3.5 text-left transition-colors flex items-start gap-3 cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-50/90 dark:bg-emerald-950/30 border-l-4 border-emerald-600'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                        conv.isGroup
                          ? 'bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300'
                          : conv.isChurchMember
                          ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {String(conv.name || '?')
                        .substring(0, 2)
                        .toUpperCase()}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                          {conv.name}
                        </span>
                        {conv.timestamp ? (
                          <span className="text-[10px] text-slate-400 shrink-0">
                            {formatTime(conv.timestamp)}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        {conv.phone && !conv.isGroup && (
                          <span className="text-[10px] text-slate-400 font-mono">{conv.phone}</span>
                        )}
                        {conv.ministry && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-medium">
                            {conv.ministry}
                          </span>
                        )}
                      </div>

                      {conv.upcomingAssignment && (
                        <div className="mt-1">{renderAssignmentBadge(conv.upcomingAssignment)}</div>
                      )}

                      {conv.lastMessage?.body && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-1">
                          {conv.lastMessage.fromMe ? 'You: ' : ''}
                          {conv.lastMessage.body}
                        </p>
                      )}
                    </div>

                    {conv.unreadCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white font-bold text-[10px] shrink-0">
                        {conv.unreadCount}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT PANE: Active Conversation Thread */}
        <div className="flex-1 flex flex-col min-w-0 bg-[#efeae2] dark:bg-slate-950">
          {selectedChat ? (
            <>
              {/* Active Contact Header */}
              <div className="px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold text-xs shrink-0">
                    {String(selectedChat.name || '?')
                      .substring(0, 2)
                      .toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {selectedChat.name}
                      </h3>
                      {selectedChat.phone && (
                        <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                          ({selectedChat.phone})
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap">
                      {selectedChat.roles?.length > 0 && (
                        <span>Roles: {selectedChat.roles.join(', ')}</span>
                      )}
                      {selectedChat.isGroup && <span>WhatsApp Group</span>}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {renderAssignmentBadge(selectedChat.upcomingAssignment)}
                </div>
              </div>

              {/* Quick Roster Templates Bar */}
              {!selectedChat.isGroup && (
                <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto scrollbar-none">
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
                    Quick Fill:
                  </span>
                  <button
                    type="button"
                    onClick={() => applyQuickTemplate('rsvp_invite')}
                    className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                  >
                    📅 Serving Invite (Reply YES/NO)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickTemplate('schedule_change')}
                    className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                  >
                    🔄 Schedule Change Notice
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickTemplate('reminder')}
                    className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                  >
                    ⏰ Friendly Reminder
                  </button>
                </div>
              )}

              {/* Chat Messages Scroll Area */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {loadingMessages && messages.length === 0 ? (
                  <div className="text-center py-12 text-xs text-slate-500">Loading WhatsApp messages...</div>
                ) : messages.length === 0 ? (
                  <div className="text-center py-12 space-y-2">
                    <div className="inline-block px-4 py-2 rounded-xl bg-white/80 dark:bg-slate-900/80 text-xs text-slate-500 dark:text-slate-400 shadow-xs">
                      No messages yet with <strong>{selectedChat.name}</strong>. Send a message below to start chatting via WhatsApp!
                    </div>
                  </div>
                ) : (
                  messages.map((msg, idx) => {
                    const isOutbound = msg.direction === 'outbound';
                    const isRsvpReply = msg.message_type === 'rsvp_reply';
                    const isInvite = ['rsvp_invite', 'rsvp_reminder', 'rsvp_promotion', 'schedule_update'].includes(
                      msg.message_type
                    );

                    return (
                      <div
                        key={msg.id || idx}
                        className={`flex flex-col ${isOutbound ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[82%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 text-xs shadow-xs ${
                            isOutbound
                              ? 'bg-[#d9fdd3] dark:bg-emerald-900/80 text-slate-900 dark:text-slate-100 rounded-tr-xs'
                              : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-tl-xs'
                          }`}
                        >
                          {(isInvite || isRsvpReply) && (
                            <div className="mb-1 flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-black/10 dark:bg-white/10">
                                {isRsvpReply ? '⚡ Auto RSVP Response' : '🗓️ Roster Notification'}
                              </span>
                            </div>
                          )}
                          <div className="whitespace-pre-wrap leading-relaxed break-words">{msg.body}</div>
                          <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                            <span>{formatTime(msg.timestamp)}</span>
                            {isOutbound && <CheckCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Message Composer */}
              <form
                onSubmit={(e) => handleSendMessage(e)}
                className="p-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-end gap-2"
              >
                <textarea
                  rows={2}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage(e);
                    }
                  }}
                  placeholder={`Message ${selectedChat.name} on WhatsApp... (Enter to send, Shift+Enter for new line)`}
                  className="flex-1 px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-emerald-500 resize-none"
                />
                <button
                  type="submit"
                  disabled={sending || !inputText.trim()}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-emerald-600/20 cursor-pointer shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span>{sending ? 'Sending...' : 'Send'}</span>
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-center text-xs text-slate-500">
              Select a person or WhatsApp conversation on the left to message them directly.
            </div>
          )}
        </div>
      </div>

      {/* QR Code Scanner Modal if Gateway is Disconnected */}
      {showQrModal && gatewayStatus.qr_image && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 max-w-sm w-full text-center space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Link WhatsApp to ServeSync
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Open WhatsApp on your phone &rarr; <strong>Linked Devices</strong> &rarr; <strong>Link a Device</strong>
            </p>
            <img
              src={gatewayStatus.qr_image}
              alt="WhatsApp QR"
              className="w-56 h-56 mx-auto rounded-xl border border-slate-200 dark:border-slate-700"
            />
            <button
              type="button"
              onClick={() => setShowQrModal(false)}
              className="w-full py-2 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-bold"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
