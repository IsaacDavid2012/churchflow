import React, { useState, useEffect, useCallback } from 'react';
import { ShieldCheck, Check, X, RefreshCw, Clock, CheckCircle2, XCircle, History, BarChart3 } from 'lucide-react';
import { api } from '../api';
import { AuditTrailPanel, AnalyticsOverviewPanel } from './AnalyticsAndAuditPanel';

const ACTION_BADGES = {
  deadline_auto_promote: { label: 'Deadline Promotion', color: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' },
  whatsapp_24h_reminder: { label: '24h WhatsApp Reminder', color: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' },
  decline_auto_promote: { label: 'Decline Replacement', color: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300' },
  auto_shuffle: { label: 'Auto-Shuffle Lineup', color: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300' },
};

export default function ApprovalsInbox() {
  const [statusFilter, setStatusFilter] = useState('pending');
  const [approvals, setApprovals] = useState([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  const loadApprovals = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getApprovals(statusFilter);
      setApprovals(data.approvals || []);
      setPendingCount(data.pendingCount || 0);
    } catch (err) {
      setError(err.message || 'Failed to load approvals');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadApprovals();
  }, [loadApprovals]);

  const handleApprove = async (id) => {
    setBusyId(id);
    setError('');
    try {
      await api.approveAction(id);
      await loadApprovals();
    } catch (err) {
      setError(err.message || 'Failed to approve');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (id) => {
    const note = window.prompt('Optional reason for rejecting:') || '';
    setBusyId(id);
    setError('');
    try {
      await api.rejectAction(id, note);
      await loadApprovals();
    } catch (err) {
      setError(err.message || 'Failed to reject');
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveAll = async () => {
    if (approvals.length === 0) return;
    setBusyId('all');
    setError('');
    try {
      await api.approveAllActions(approvals.map((a) => a.id));
      await loadApprovals();
    } catch (err) {
      setError(err.message || 'Failed to approve all');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Admin Approvals Inbox</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All automated promotions, reminders, and replacements wait here for your approval. YouTube Live remains automatic.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {statusFilter === 'pending' && approvals.length > 0 && (
            <button
              onClick={handleApproveAll}
              disabled={busyId === 'all'}
              className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              Approve All ({approvals.length})
            </button>
          )}
          <button
            onClick={loadApprovals}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2 flex-wrap">
        {[
          { id: 'pending', label: `Pending (${pendingCount})`, icon: Clock },
          { id: 'approved', label: 'Approved', icon: CheckCircle2 },
          { id: 'rejected', label: 'Rejected', icon: XCircle },
          { id: 'audit', label: 'Audit & Undo', icon: History },
          { id: 'analytics', label: 'Team & Song Analytics', icon: BarChart3 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = statusFilter === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                active
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-sm">
          {error}
        </div>
      )}

      {statusFilter === 'audit' ? (
        <AuditTrailPanel />
      ) : statusFilter === 'analytics' ? (
        <AnalyticsOverviewPanel />
      ) : loading ? (
        <div className="py-12 text-center text-sm text-slate-500">Loading approvals...</div>
      ) : approvals.length === 0 ? (
        <div className="py-12 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 text-sm">
          No {statusFilter} actions right now.
        </div>
      ) : (
        <div className="space-y-3">
          {approvals.map((item) => {
            const badge = ACTION_BADGES[item.action_type] || {
              label: item.action_type,
              color: 'bg-slate-100 text-slate-700',
            };
            const isBusy = busyId === item.id;
            return (
              <div
                key={item.id}
                className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${badge.color}`}>
                      {badge.label}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {new Date(item.created_at).toLocaleString()}
                    </span>
                  </div>
                  <h3 className="font-semibold text-slate-900 dark:text-white text-sm">{item.title}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{item.summary}</p>
                  {item.reviewed_by_name && (
                    <p className="text-[11px] text-slate-400">
                      {item.status === 'approved' ? 'Approved' : 'Rejected'} by {item.reviewed_by_name}
                      {item.decision_note ? ` — "${item.decision_note}"` : ''}
                    </p>
                  )}
                </div>

                {item.status === 'pending' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => handleApprove(item.id)}
                      disabled={isBusy}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      onClick={() => handleReject(item.id)}
                      disabled={isBusy}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-rose-100 text-slate-700 hover:text-rose-700 dark:bg-slate-800 dark:text-slate-300 text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
