const SETLIST_CACHE_KEY = 'churchflow_offline_setlists_v1';
const SONG_CACHE_KEY = 'churchflow_offline_songs_v1';

export function saveSetlistOffline(setlist) {
  if (!setlist?.id) return;
  try {
    const raw = localStorage.getItem(SETLIST_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[setlist.id] = { ...setlist, cachedAt: new Date().toISOString() };
    localStorage.setItem(SETLIST_CACHE_KEY, JSON.stringify(map));
  } catch (_) {}
}

export function getOfflineSetlist(setlistId) {
  try {
    const raw = localStorage.getItem(SETLIST_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    return map[setlistId] || null;
  } catch (_) {
    return null;
  }
}

export function listOfflineSetlists() {
  try {
    const raw = localStorage.getItem(SETLIST_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    return Object.values(map);
  } catch (_) {
    return [];
  }
}

export function saveSongOffline(song) {
  if (!song?.id) return;
  try {
    const raw = localStorage.getItem(SONG_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[song.id] = { ...song, cachedAt: new Date().toISOString() };
    localStorage.setItem(SONG_CACHE_KEY, JSON.stringify(map));
  } catch (_) {}
}

export function getOfflineSong(songId) {
  try {
    const raw = localStorage.getItem(SONG_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    return map[songId] || null;
  } catch (_) {
    return null;
  }
}
