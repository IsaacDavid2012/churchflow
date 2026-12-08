import React, { useState, useEffect } from 'react';
import { X, Check, AlertTriangle, UserCheck, ShieldAlert, Sparkles } from 'lucide-react';
import { api } from '../api';
import { formatLastServed } from '../utils/date';

export default function ManualOverrideModal({
  isOpen,
  onClose,
  serviceId,
  positionId,
  positionName,
  roleSlot,
  currentMusicianId,
  onOverrideSaved,
  autoFillRest = false,
  onToggleAutoFillRest,
}) {
  const [candidates, setCandidates] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [notes, setNotes] = useState('');
  const [notifyWhatsApp, setNotifyWhatsApp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen && serviceId && positionId) {
      setSelectedId(currentMusicianId || '');
      setNotes('');
      setNotifyWhatsApp(false);
      loadCandidates();
    }
  }, [isOpen, serviceId, positionId, currentMusicianId]);

  async function loadCandidates() {
    setLoading(true);
    try {
      const data = await api.getCandidates(serviceId, positionId);
      setCandidates(data.candidates || []);
    } catch (err) {
      setError('Failed to load candidate list');
    } finally {
      setLoading(false);
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError('');

    try {
      await api.overrideSlot(serviceId, {
        position_id: positionId,
        role_slot: roleSlot,
        musician_id: selectedId || null,
        notes,
        auto_roster: Boolean(autoFillRest && selectedId),
        notify_whatsapp: Boolean(notifyWhatsApp && selectedId && selectedId !== currentMusicianId),
      });
      onOverrideSaved();
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to assign slot');
    } finally {
      setSaving(false);
    }
  }

  if (!isOpen) return null;

  const qualifiedCandidates = candidates.filter((m) => m.has_role);
  const displayedCandidates = qualifiedCandidates;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-2xl relative max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Assign Team Member: {positionName}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {autoFillRest
                ? `Auto-Fill Rest is ON: Selecting a member for ${positionName} will also auto-fill the remaining positions.`
                : `Select a team member for ${positionName} (only this position will be set).`}
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-white p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="mt-3 p-3 rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 text-red-600 dark:text-red-400 text-xs">
            {error}
          </div>
        )}

        {/* Filter header */}
        {!loading && (
          <div className="flex items-center justify-between mt-3 px-1 text-xs">
            <span className="text-red-600 dark:text-red-400 font-bold">
              Showing {qualifiedCandidates.length} eligible member{qualifiedCandidates.length === 1 ? '' : 's'} for {positionName}
            </span>
          </div>
        )}

        {/* Candidate Selector List */}
        <div className="my-3 overflow-y-auto flex-1 pr-1 space-y-2">
          {loading ? (
            <div className="text-xs text-slate-400 text-center py-8">Loading candidates...</div>
          ) : (
            <>
              {/* Option to leave vacant */}
              <div
                onClick={() => setSelectedId('')}
                className={`p-3 rounded-xl border cursor-pointer transition-all ${
                  selectedId === ''
                    ? 'bg-red-50 dark:bg-red-500/15 border-red-500 text-slate-900 dark:text-white'
                    : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs">Leave Slot Vacant (Unassigned)</span>
                  {selectedId === '' && <Check className="w-4 h-4 text-red-600 dark:text-red-400" />}
                </div>
              </div>

              {displayedCandidates.length === 0 ? (
                <div className="p-6 text-center rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 text-xs space-y-2">
                  <p>No team members currently tagged for <strong>{positionName}</strong>.</p>
                  <button
                    type="button"
                    onClick={() => setShowOnlyQualified(false)}
                    className="px-3 py-1.5 rounded-lg bg-red-50 dark:bg-red-500/20 text-red-600 dark:text-red-300 font-bold"
                  >
                    Show all team members ({candidates.length})
                  </button>
                </div>
              ) : (
                displayedCandidates.map((m) => {
                  const isSelected = selectedId === m.id;
                  const isAvailable = m.availability_status === 'available';
                  const isDeclined = m.availability_status === 'declined';

                  return (
                    <div
                      key={m.id}
                      onClick={() => setSelectedId(m.id)}
                      className={`p-3.5 rounded-xl border cursor-pointer transition-all ${
                        isSelected
                          ? 'bg-red-50 dark:bg-red-500/20 border-red-500 text-slate-900 dark:text-white shadow-sm'
                          : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center space-x-2">
                            <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">{m.name}</span>
                            {m.currently_assigned_as && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/30">
                                Assigned: {m.currently_assigned_as}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center space-x-2 mt-1.5 flex-wrap gap-y-1">
                            {/* Availability badge */}
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                isAvailable
                                  ? 'bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30'
                                  : isDeclined
                                  ? 'bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30'
                                  : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {m.availability_status === 'available'
                                ? '✓ Available'
                                : m.availability_status === 'declined'
                                ? '✕ Declined'
                                : '? No Response'}
                            </span>

                            {/* Role match badge */}
                            {m.has_role ? (
                              <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                                Tagged for {positionName}
                              </span>
                            ) : (
                              <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400/80">
                                Not tagged for {positionName}
                              </span>
                            )}

                            {/* Last served */}
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              • Last: {formatLastServed(m.last_served_date)}
                            </span>
                          </div>
                        </div>

                        <div className="shrink-0 pt-0.5">
                          {isSelected && <Check className="w-5 h-5 text-red-600 dark:text-red-400" />}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>

        {/* Notes, Auto-Fill Toggle & Save */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 shrink-0 space-y-3">
          {onToggleAutoFillRest && (
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Auto-fill remaining positions when saving this person
              </span>
              <button
                type="button"
                onClick={onToggleAutoFillRest}
                className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors cursor-pointer ${
                  autoFillRest ? 'bg-red-600 justify-end' : 'bg-slate-300 dark:bg-slate-600 justify-start'
                }`}
              >
                <span className="bg-white w-4 h-4 rounded-full shadow-sm" />
              </button>
            </div>
          )}

          {selectedId && selectedId !== currentMusicianId && (
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60">
              <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                💬 Send WhatsApp invite ONLY to this person (Reply YES/NO)
              </span>
              <button
                type="button"
                onClick={() => setNotifyWhatsApp(!notifyWhatsApp)}
                className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors cursor-pointer ${
                  notifyWhatsApp ? 'bg-emerald-600 justify-end' : 'bg-slate-300 dark:bg-slate-600 justify-start'
                }`}
              >
                <span className="bg-white w-4 h-4 rounded-full shadow-sm" />
              </button>
            </div>
          )}

          <input
            type="text"
            placeholder="Optional assignment note"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-red-500"
          />

          <div className="flex justify-end space-x-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold shadow-lg shadow-red-600/20 disabled:opacity-50"
            >
              {saving ? 'Saving...' : autoFillRest && selectedId ? 'Assign & Auto-Fill Rest' : 'Save Assignment'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
