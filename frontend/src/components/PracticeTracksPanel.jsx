import React, { useState, useEffect, useCallback } from 'react';
import { Headphones, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';

function isSafeHttpUrl(url) {
  try {
    const u = new URL(String(url || '').trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export default function PracticeTracksPanel({ songId, canEdit }) {
  const [tracks, setTracks] = useState([]);
  const [title, setTitle] = useState('');
  const [trackType, setTrackType] = useState('reference');
  const [audioUrl, setAudioUrl] = useState('');
  const [bpm, setBpm] = useState('');
  const [capo, setCapo] = useState('0');
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState('');

  const loadTracks = useCallback(async () => {
    if (!songId) return;
    try {
      const res = await api.getPracticeTracks(songId);
      setTracks(res.tracks || []);
    } catch (_) {}
  }, [songId]);

  useEffect(() => {
    loadTracks();
  }, [loadTracks]);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!isSafeHttpUrl(audioUrl)) {
      setError('Audio URL must start with https:// or http://');
      return;
    }
    setError('');
    try {
      await api.addPracticeTrack(songId, {
        title: title.trim(),
        track_type: trackType,
        audio_url: audioUrl.trim(),
        bpm: bpm ? parseInt(bpm, 10) : null,
        capo: parseInt(capo, 10) || 0,
      });
      setTitle('');
      setAudioUrl('');
      setBpm('');
      setCapo('0');
      setShowAdd(false);
      await loadTracks();
    } catch (err) {
      setError(err.message || 'Failed to add practice track');
    }
  };

  const handleDelete = async (trackId) => {
    try {
      await api.deletePracticeTrack(songId, trackId);
      await loadTracks();
    } catch (err) {
      setError(err.message || 'Failed to delete track');
    }
  };

  if (!songId) return null;

  return (
    <div className="mt-4 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
          <Headphones className="w-4 h-4 text-indigo-500" />
          <span>Practice Mode (Audio Stems, Click & Reference Tracks)</span>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold flex items-center gap-1"
          >
            <Plus className="w-3 h-3" />
            Add Track
          </button>
        )}
      </div>

      {error && <div className="text-xs text-rose-600">{error}</div>}

      {showAdd && canEdit && (
        <form onSubmit={handleAdd} className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Track Title"
            className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <select
            value={trackType}
            onChange={(e) => setTrackType(e.target.value)}
            className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="reference">Reference</option>
            <option value="click">Click Track</option>
            <option value="stem">Instrument Stem</option>
          </select>
          <input
            type="number"
            min="30"
            max="300"
            value={bpm}
            onChange={(e) => setBpm(e.target.value)}
            placeholder="BPM"
            className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <input
            type="number"
            min="0"
            max="12"
            value={capo}
            onChange={(e) => setCapo(e.target.value)}
            placeholder="Capo"
            className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <input
            type="url"
            required
            value={audioUrl}
            onChange={(e) => setAudioUrl(e.target.value)}
            placeholder="https://... (MP3/M4A URL)"
            className="col-span-2 sm:col-span-3 px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <button type="submit" className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold">
            Save
          </button>
        </form>
      )}

      {tracks.length === 0 ? (
        <p className="text-[11px] text-slate-400">No practice tracks attached to this song yet.</p>
      ) : (
        <div className="space-y-2">
          {tracks.map((t) => (
            <div key={t.id} className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">{t.title}</span>
                  <span className="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-300">
                    {t.track_type}
                  </span>
                  {t.bpm && <span className="text-[10px] text-slate-500">{t.bpm} BPM</span>}
                  {t.capo > 0 && <span className="text-[10px] text-slate-500">Capo {t.capo}</span>}
                </div>
                {canEdit && (
                  <button type="button" onClick={() => handleDelete(t.id)} className="text-slate-400 hover:text-rose-600 p-1">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {isSafeHttpUrl(t.audio_url) && (
                <audio controls preload="none" src={t.audio_url} className="w-full h-8" />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
