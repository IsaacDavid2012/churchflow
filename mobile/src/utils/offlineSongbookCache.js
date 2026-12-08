import AsyncStorage from '@react-native-async-storage/async-storage';

const SETLIST_CACHE_KEY = '@churchflow_offline_setlists_v1';
const SONG_CACHE_KEY = '@churchflow_offline_songs_v1';

export async function saveSetlistOffline(setlist) {
  if (!setlist?.id) return;
  try {
    const raw = await AsyncStorage.getItem(SETLIST_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[setlist.id] = { ...setlist, cachedAt: new Date().toISOString() };
    await AsyncStorage.setItem(SETLIST_CACHE_KEY, JSON.stringify(map));
  } catch (_) {}
}

export async function getOfflineSetlist(setlistId) {
  try {
    const raw = await AsyncStorage.getItem(SETLIST_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    return map[setlistId] || null;
  } catch (_) {
    return null;
  }
}

export async function listOfflineSetlists() {
  try {
    const raw = await AsyncStorage.getItem(SETLIST_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    return Object.values(map);
  } catch (_) {
    return [];
  }
}

export async function saveSongOffline(song) {
  if (!song?.id) return;
  try {
    const raw = await AsyncStorage.getItem(SONG_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[song.id] = { ...song, cachedAt: new Date().toISOString() };
    await AsyncStorage.setItem(SONG_CACHE_KEY, JSON.stringify(map));
  } catch (_) {}
}

export async function getOfflineSong(songId) {
  try {
    const raw = await AsyncStorage.getItem(SONG_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    return map[songId] || null;
  } catch (_) {
    return null;
  }
}
