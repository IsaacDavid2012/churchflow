import React, { useState, useEffect } from 'react';
import { X, Calendar, Clock, Check, AlertCircle, History, RefreshCw, Plus } from 'lucide-react';
import { api } from '../api';

export default function SongHistoryModal({ song, onClose, onHistoryUpdated, onShowToast }) {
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
        const data = await api.getSongHistory(song.id);
        setHistory(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error('Failed to load history:', err);
      } finally {
        setLoading(false);
      }
    }
    fetchHistory();
  }, [song?.id]);

  async function handleMarkSungToday() {
    if (!song?.id) return;
    setMarking(true);
    try {
      await api.addSongHistory(song.id, {
        playedKey,
        setlistName,
        playedAt: new Date().toISOString(),
      });
      // Refresh history list
      const data = await api.getSongHistory(song.id);
      setHistory(Array.isArray(data) ? data : []);
      if (onShowToast) onShowToast(`Marked "${song.title}" as sung today!`, 'success');
      if (onHistoryUpdated) onHistoryUpdated();
    } catch (err) {
      if (onShowToast) onShowToast('Failed to mark song: ' + err.message, 'error');
    } finally {
      setMarking(false);
    }
  }

  // Calculate fatigue: days since last sung
  let daysSinceLastSung = null;
  let isFatigued = false;
  if (history.length > 0) {
    const lastDate = new Date(history[0].played_at);
    const diffTime = Math.abs(new Date() - lastDate);
    daysSinceLastSung = Math.floor(diffTime / (1000 * 60 * 60 * 24));
    isFatigued = daysSinceLastSung < 14;
  }

  if (!song) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150">
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/60 dark:bg-slate-800/40">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
              <History className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white leading-tight">
                Song History & Fatigue Tracker
              </h3>
              <p className="text-xs text-slate-500">
                {song.title} {song.artist ? `• ${song.artist}` : ''}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body Content */}
        <div className="p-6 space-y-4">
          {/* Stats Bar */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-center">
              <span className="text-xs text-slate-400 font-medium">Times Sung</span>
              <p className="text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">{history.length}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-center">
              <span className="text-xs text-slate-400 font-medium">Last Sung</span>
              <p className="text-sm font-bold text-slate-800 dark:text-slate-200 mt-1">
                {daysSinceLastSung === null
                  ? 'Never'
                  : daysSinceLastSung === 0
                  ? 'Today'
                  : `${daysSinceLastSung}d ago`}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-center">
              <span className="text-xs text-slate-400 font-medium">Last Key</span>
              <p className="text-xl font-extrabold text-amber-500 mt-0.5">{history[0]?.played_key || song.key || 'C'}</p>
            </div>
          </div>

          {/* Fatigue Warning Alert */}
          {isFatigued && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-300">
              <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
              <div>
                <span className="font-bold">Song Fatigue Notice:</span> Sung recently ({daysSinceLastSung} days ago on{' '}
                {new Date(history[0].played_at).toLocaleDateString()}). Consider spacing out or rotating songs.
              </div>
            </div>
          )}

          {/* Log Sung Action Box */}
          <div className="p-3.5 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/20 border border-indigo-200/60 dark:border-indigo-800/40 flex items-center justify-between gap-3">
            <div className="flex-1">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Mark Sung Live Today</span>
              <div className="flex gap-2 mt-1">
                <input
                  type="text"
                  value={setlistName}
                  onChange={(e) => setSetlistName(e.target.value)}
                  placeholder="Service name..."
                  className="flex-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  value={playedKey}
                  onChange={(e) => setPlayedKey(e.target.value)}
                  placeholder="Key"
                  className="w-14 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold text-center"
                />
              </div>
            </div>
            <button
              onClick={handleMarkSungToday}
              disabled={marking}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors"
            >
              {marking ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Mark Sung
            </button>
          </div>

          {/* Play History Timeline List */}
          <div>
            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Service History Log</h4>
            <div className="max-h-52 overflow-y-auto space-y-2 pr-1">
              {loading ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  <RefreshCw className="w-4 h-4 animate-spin mx-auto mb-1 text-indigo-500" />
                  Loading history...
                </div>
              ) : history.length === 0 ? (
                <p className="text-xs text-slate-400 italic py-4 text-center">No service history recorded yet.</p>
              ) : (
                history.map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/50 flex items-center justify-between text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-7 h-7 rounded-lg bg-slate-200 dark:bg-slate-700 flex items-center justify-center font-bold text-slate-700 dark:text-slate-300 text-[11px]">
                        {item.played_key || 'C'}
                      </div>
                      <div>
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          {item.setlist_name || 'Live Service'}
                        </p>
                        <p className="text-[10px] text-slate-400 flex items-center gap-1">
                          <Calendar className="w-2.5 h-2.5" />
                          {new Date(item.played_at).toLocaleDateString(undefined, {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          })}
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] uppercase font-semibold text-slate-400 px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700">
                      {item.source || 'setlist'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
