import React, { useState, useEffect, useCallback } from 'react';
import { CalendarOff, Plus, Trash2, X } from 'lucide-react';
import { api } from '../api';

export default function BlackoutsModal({ person, onClose }) {
  const [blackouts, setBlackouts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [recurrenceRule, setRecurrenceRule] = useState('none');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const loadBlackouts = useCallback(async () => {
    if (!person?.id) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.getBlackouts(person.id);
      setBlackouts(res.blackouts || []);
    } catch (err) {
      setError(err.message || 'Failed to load blackout dates');
    } finally {
      setLoading(false);
    }
  }, [person?.id]);

  useEffect(() => {
    loadBlackouts();
  }, [loadBlackouts]);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!startDate) return;
    setSaving(true);
    setError('');
    try {
      await api.createBlackout(person.id, {
        start_date: startDate,
        end_date: endDate || startDate,
        recurrence_rule: recurrenceRule,
        reason: reason.trim(),
      });
      setStartDate('');
      setEndDate('');
      setRecurrenceRule('none');
      setReason('');
      await loadBlackouts();
    } catch (err) {
      setError(err.message || 'Failed to save blackout date');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (blackoutId) => {
    setError('');
    try {
      await api.deleteBlackout(person.id, blackoutId);
      await loadBlackouts();
    } catch (err) {
      setError(err.message || 'Failed to delete blackout date');
    }
  };

  if (!person) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <CalendarOff className="w-5 h-5 text-rose-500" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Blackout Dates — {person.name}</h3>
              <p className="text-[11px] text-slate-500">Auto-shuffle skips members during blackout dates.</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-slate-50 dark:bg-slate-800/40 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Start Date *</label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">End Date</label>
              <input
                type="date"
                value={endDate}
                min={startDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Recurrence</label>
              <select
                value={recurrenceRule}
                onChange={(e) => setRecurrenceRule(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="none">One-time</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Reason</label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Travelling"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Blackout
              </button>
            </div>
          </form>

          {loading ? (
            <div className="py-6 text-center text-xs text-slate-400">Loading blackout dates...</div>
          ) : blackouts.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">No blackout dates recorded.</div>
          ) : (
            <div className="space-y-2">
              {blackouts.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60"
                >
                  <div>
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {String(b.start_date).slice(0, 10)}
                      {b.end_date && String(b.end_date).slice(0, 10) !== String(b.start_date).slice(0, 10)
                        ? ` → ${String(b.end_date).slice(0, 10)}`
                        : ''}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {b.recurrence_rule && b.recurrence_rule !== 'none' ? `Repeats ${b.recurrence_rule} · ` : ''}
                      {b.reason || 'Unavailable'}
                    </div>
                  </div>
                  <button
                    onClick={() => handleDelete(b.id)}
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                    title="Remove blackout"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
