import React, { useState, useEffect, useCallback } from 'react';
import { CalendarClock, ArrowLeftRight, Check, X } from 'lucide-react';
import { api } from '../api';

export default function ServiceRehearsalAndSwaps({ serviceId, serviceDate, assignments = [], musicians = [], user, canEdit }) {
  const [rehearsal, setRehearsal] = useState(null);
  const [rehearsalDate, setRehearsalDate] = useState(serviceDate ? String(serviceDate).slice(0, 10) : '');
  const [callTime, setCallTime] = useState('08:30 AM');
  const [location, setLocation] = useState('Main Sanctuary');
  const [notes, setNotes] = useState('');
  const [swaps, setSwaps] = useState([]);
  const [swapPositionId, setSwapPositionId] = useState('');
  const [swapRequesterId, setSwapRequesterId] = useState('');
  const [swapTargetId, setSwapTargetId] = useState('');
  const [swapReason, setSwapReason] = useState('');
  const [msg, setMsg] = useState('');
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
        setNotes(rehRes.rehearsal.notes || '');
      }
      setSwaps(swapRes?.swaps || []);
    } catch (_) {}
  }, [serviceId, serviceDate]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const myMusician = musicians.find((m) => m.user_id && user?.id && String(m.user_id) === String(user.id));

  const handleSaveRehearsal = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      await api.saveServiceRehearsal(serviceId, {
        rehearsal_date: rehearsalDate,
        call_time: callTime,
        location,
        notes,
      });
      setMsg('Rehearsal schedule saved.');
      await loadData();
    } catch (err) {
      setMsg(err.message || 'Failed to save rehearsal');
    } finally {
      setBusy(false);
    }
  };

  const handleRehearsalRsvp = async (status) => {
    if (!myMusician?.id) return;
    setBusy(true);
    try {
      await api.rsvpRehearsal(serviceId, { musician_id: myMusician.id, status });
      setMsg(`Rehearsal RSVP marked as ${status}.`);
      await loadData();
    } catch (err) {
      setMsg(err.message || 'Failed to update rehearsal RSVP');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSwap = async (e) => {
    e.preventDefault();
    if (!swapPositionId || !swapTargetId) return;
    const requesterId = swapRequesterId || myMusician?.id;
    if (!requesterId) {
      setMsg('Select a requester musician.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      await api.createSwapRequest(serviceId, {
        position_id: swapPositionId,
        requester_musician_id: requesterId,
        target_musician_id: swapTargetId,
        reason: swapReason.trim() || 'Requested via Web',
      });
      setSwapReason('');
      setMsg('Swap request sent.');
      await loadData();
    } catch (err) {
      setMsg(err.message || 'Failed to request swap');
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
      setMsg(err.message || 'Failed to respond to swap');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
      {msg && (
        <div className="lg:col-span-2 p-2.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-700 dark:text-indigo-300">
          {msg}
        </div>
      )}

      {/* Rehearsal & Soundcheck */}
      <div className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
            <CalendarClock className="w-4 h-4 text-indigo-500" />
            <span>Rehearsal & Soundcheck</span>
          </div>
          {rehearsal && myMusician && (
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => handleRehearsalRsvp('attending')}
                disabled={busy}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold"
              >
                Attending
              </button>
              <button
                onClick={() => handleRehearsalRsvp('absent')}
                disabled={busy}
                className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold"
              >
                Can&apos;t Make It
              </button>
            </div>
          )}
        </div>

        {canEdit ? (
          <form onSubmit={handleSaveRehearsal} className="grid grid-cols-2 gap-2">
            <input
              type="date"
              value={rehearsalDate}
              onChange={(e) => setRehearsalDate(e.target.value)}
              required
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              value={callTime}
              onChange={(e) => setCallTime(e.target.value)}
              placeholder="Call time (e.g. 08:30 AM)"
              required
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Location"
              className="col-span-2 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            <div className="col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                Save Rehearsal
              </button>
            </div>
          </form>
        ) : rehearsal ? (
          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
            <div><span className="font-semibold">Date:</span> {String(rehearsal.rehearsal_date).slice(0, 10)} at {rehearsal.call_time}</div>
            <div><span className="font-semibold">Location:</span> {rehearsal.location || 'Main Sanctuary'}</div>
          </div>
        ) : (
          <p className="text-xs text-slate-400">No rehearsal scheduled yet.</p>
        )}
      </div>

      {/* Peer Swap Requests */}
      <div className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
          <ArrowLeftRight className="w-4 h-4 text-amber-500" />
          <span>Peer Swap Requests</span>
        </div>

        <form onSubmit={handleCreateSwap} className="grid grid-cols-2 gap-2">
          <select
            value={swapPositionId}
            onChange={(e) => {
              setSwapPositionId(e.target.value);
              const match = assignments.find((a) => String(a.position_id) === e.target.value && a.role_slot === 'primary');
              if (match?.musician_id) setSwapRequesterId(match.musician_id);
            }}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          >
            <option value="">Select Position...</option>
            {assignments.filter((a) => a.role_slot === 'primary').map((a) => (
              <option key={a.id || a.position_id} value={a.position_id}>
                {a.position_name} ({a.musician_name || 'Unassigned'})
              </option>
            ))}
          </select>
          <select
            value={swapTargetId}
            onChange={(e) => setSwapTargetId(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          >
            <option value="">Swap With Teammate...</option>
            {musicians.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
          <input
            type="text"
            value={swapReason}
            onChange={(e) => setSwapReason(e.target.value)}
            placeholder="Reason (optional)"
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={busy || !swapPositionId || !swapTargetId}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50"
          >
            Request Swap
          </button>
        </form>

        {swaps.length > 0 && (
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {swaps.map((s) => (
              <div key={s.id} className="flex items-center justify-between text-xs p-2 rounded-lg bg-slate-50 dark:bg-slate-800/50">
                <span className="text-slate-700 dark:text-slate-200 truncate">
                  {s.requester_name || 'Member'} → {s.target_name || 'Teammate'} ({s.status})
                </span>
                {s.status === 'pending' && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button onClick={() => handleRespondSwap(s, true)} className="p-1 rounded bg-emerald-600 text-white" title="Accept">
                      <Check className="w-3 h-3" />
                    </button>
                    <button onClick={() => handleRespondSwap(s, false)} className="p-1 rounded bg-rose-600 text-white" title="Decline">
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
