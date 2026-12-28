import React, { useState, useEffect, useCallback } from 'react';
import { RotateCcw, Search, BarChart3, AlertTriangle, Music, History, RefreshCw } from 'lucide-react';
import { api } from '../api';

export function AuditTrailPanel() {
  const [logs, setLogs] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [msg, setMsg] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getAuditTrail({ search: search.trim(), limit: 50 });
      setLogs(data.logs || []);
    } catch (err) {
      setMsg(err.message || 'Failed to load audit trail');
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const handleUndo = async (logId) => {
    if (!window.confirm('Undo this action?')) return;
    setBusyId(logId);
    setMsg('');
    try {
      const res = await api.undoAuditAction(logId);
      setMsg(res.message || 'Action undone.');
      await loadLogs();
    } catch (err) {
      setMsg(err.message || 'Could not undo action');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search audit events..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          />
        </div>
        <button
          onClick={loadLogs}
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {msg && (
        <div className="p-2.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-700 dark:text-indigo-300">
          {msg}
        </div>
      )}

      {loading ? (
        <div className="py-10 text-center text-xs text-slate-400">Loading audit trail...</div>
      ) : logs.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">No audit events found.</div>
      ) : (
        <div className="space-y-2">
          {logs.map((log) => (
            <div
              key={log.id}
              className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <History className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                    {log.event_type || 'event'}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {log.created_at ? new Date(log.created_at).toLocaleString() : ''}
                  </span>
                  {log.undone_at && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                      UNDONE
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-200 mt-1 break-words">{log.message}</p>
              </div>
              {!log.undone_at && (
                <button
                  onClick={() => handleUndo(log.id)}
                  disabled={busyId === log.id}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center gap-1 shrink-0 disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  Undo
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AnalyticsOverviewPanel() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getAnalyticsOverview();
      setData(res);
    } catch (err) {
      setError(err.message || 'Failed to load analytics');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <div className="py-10 text-center text-xs text-slate-400">Loading analytics...</div>;
  if (error) return <div className="p-3 rounded-lg bg-rose-50 text-rose-700 text-xs">{error}</div>;

  const burnout = data?.burnoutWarnings || data?.burnout_warnings || [];
  const members = data?.memberStats || data?.members || [];
  const topSongs = data?.topSongs || data?.top_songs || [];

  return (
    <div className="space-y-4">
      {burnout.length > 0 && (
        <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 space-y-2">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-bold text-xs">
            <AlertTriangle className="w-4 h-4" />
            <span>Burnout Warnings (Consecutive Sundays Served)</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {burnout.map((b, i) => (
              <span key={b.id || i} className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-900 dark:text-amber-200">
                {b.name}: {b.consecutive_sundays || b.consecutiveSundays || b.count} Sundays
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-2">
          <div className="flex items-center gap-2 font-bold text-xs text-slate-800 dark:text-slate-100">
            <BarChart3 className="w-4 h-4 text-indigo-500" />
            <span>Volunteer Fairness & Confirmation Rates</span>
          </div>
          {members.length === 0 ? (
            <p className="text-xs text-slate-400">No volunteer serving stats yet.</p>
          ) : (
            <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
              {members.slice(0, 20).map((m, idx) => (
                <div key={m.id || idx} className="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{m.name}</span>
                  <span className="text-slate-500 dark:text-slate-400 shrink-0">
                    {m.served_count ?? m.total_assignments ?? 0} served · {m.confirm_rate ?? m.confirmation_rate ?? '—'}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-2">
          <div className="flex items-center gap-2 font-bold text-xs text-slate-800 dark:text-slate-100">
            <Music className="w-4 h-4 text-emerald-500" />
            <span>Most-Played Songs & Keys</span>
          </div>
          {topSongs.length === 0 ? (
            <p className="text-xs text-slate-400">No song usage stats yet.</p>
          ) : (
            <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
              {topSongs.slice(0, 20).map((s, idx) => (
                <div key={s.id || idx} className="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{s.title}</span>
                  <span className="text-slate-500 dark:text-slate-400 shrink-0">
                    {s.play_count ?? s.count ?? 0}x {s.last_key || s.key ? `· Key ${s.last_key || s.key}` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
