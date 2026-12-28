/**
 * ChurchFlow Mobile API Client
 * 100% matched to ChurchFlow backend routes (/api)
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

async function secureGet(key) {
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return AsyncStorage.getItem(key);
  }
}

async function secureSet(key, val) {
  try {
    await SecureStore.setItemAsync(key, val);
  } catch {
    await AsyncStorage.setItem(key, val);
  }
}

async function secureDelete(key) {
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    await AsyncStorage.removeItem(key);
  }
}

export const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://serve.creativeclicks.art/api';

function buildQueryString(params = {}) {
  if (!params || typeof params !== 'object') return '';
  const parts = Object.entries(params)
    .filter(([_, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64Url(input) {
  const str = String(input || '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  let output = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < str.length; i++) {
    const val = BASE64_CHARS.indexOf(str[i]);
    if (val === -1) continue;
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  return output;
}

function decodeJwtExp(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const json = decodeBase64Url(parts[1]);
    const payload = JSON.parse(json);
    return typeof payload.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}

function isTokenExpiringSoon(token, bufferSec = 120) {
  const exp = decodeJwtExp(token);
  if (!exp) return false;
  return exp * 1000 <= Date.now() + bufferSec * 1000;
}

class ApiClient {
  constructor() {
    this.baseUrl = API_BASE_URL;
    this.token = null;
    this.refreshToken = null;
    this.refreshPromise = null;
    this.onUnauthorized = null;
  }

  get accessToken() {
    return this.token;
  }

  setOnUnauthorized(callback) {
    this.onUnauthorized = callback;
  }

  async init() {
    try {
      const [token, refreshToken, userStr] = await Promise.all([
        secureGet('churchflow_token'),
        secureGet('churchflow_refresh_token'),
        AsyncStorage.getItem('@churchflow_user'),
      ]);
      this.token = token || null;
      this.refreshToken = refreshToken || null;
      if (userStr) {
        try {
          return JSON.parse(userStr);
        } catch (e) {
          return null;
        }
      }
      return null;
    } catch (e) {
      this.token = null;
      this.refreshToken = null;
      return null;
    }
  }

  async setTokens(token, refreshToken, user = null) {
    this.token = token || null;
    this.refreshToken = refreshToken || null;
    try {
      if (token) {
        await secureSet('churchflow_token', token);
      } else {
        await secureDelete('churchflow_token');
      }
      if (refreshToken) {
        await secureSet('churchflow_refresh_token', refreshToken);
      } else {
        await secureDelete('churchflow_refresh_token');
      }
      if (user) {
        await AsyncStorage.setItem('@churchflow_user', JSON.stringify(user));
      }
    } catch (e) {
      console.warn('AsyncStorage setTokens error:', e);
    }
  }

  async clearTokens() {
    this.token = null;
    this.refreshToken = null;
    try {
      await Promise.all([
        secureDelete('churchflow_token'),
        secureDelete('churchflow_refresh_token'),
        AsyncStorage.multiRemove(['@churchflow_token', '@churchflow_refresh_token', '@churchflow_user']),
      ]);
    } catch (e) {}
  }

  async updateCachedUser(user) {
    if (!user) return;
    try {
      await AsyncStorage.setItem('@churchflow_user', JSON.stringify(user));
    } catch (e) {
      console.warn('AsyncStorage updateCachedUser error:', e);
    }
  }

  async ensureFreshSession() {
    if (!this.refreshToken) return false;
    if (!this.token || isTokenExpiringSoon(this.token, 180)) {
      const res = await this.tryRefresh();
      return res === 'ok';
    }
    return true;
  }

  async request(endpoint, options = {}) {
    const isAuthRoute = endpoint.startsWith('/auth/login') || endpoint.startsWith('/auth/refresh');
    if (!isAuthRoute && !options._retry && this.token && this.refreshToken && isTokenExpiringSoon(this.token, 120)) {
      await this.tryRefresh();
    }

    const headers = {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
      ...(options.headers || {}),
    };

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const url = `${API_BASE_URL}${endpoint}`;
    let response = await fetch(url, {
      ...options,
      headers,
    });

    // Handle token expired (try refresh once)
    if (response.status === 401 && !isAuthRoute && !options._retry) {
      if (this.refreshToken) {
        const refreshStatus = await this.tryRefresh();
        if (refreshStatus === 'ok') {
          options._retry = true;
          headers.Authorization = `Bearer ${this.token}`;
          const retryRes = await fetch(url, { ...options, headers });
          if (retryRes.status === 401) {
            await this.clearTokens();
            if (this.onUnauthorized) {
              this.onUnauthorized();
            }
            throw new Error('Unauthorized');
          }
          if (!retryRes.ok) {
            const err = await retryRes.json().catch(() => ({}));
            throw new Error(err.error || `HTTP ${retryRes.status}`);
          }
          return retryRes.json();
        }
        if (refreshStatus === 'network_error') {
          throw new Error('Network error while refreshing session');
        }
      }
      await this.clearTokens();
      if (this.onUnauthorized) {
        this.onUnauthorized();
      }
    }

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Network request failed' }));
      throw new Error(errorData.error || `HTTP ${response.status}`);
    }

    return response.json();
  }

  async tryRefresh() {
    if (!this.refreshToken) {
      return 'unauthorized';
    }
    if (this.refreshPromise) {
      return this.refreshPromise;
    }
    this.refreshPromise = (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
          },
          body: JSON.stringify({ refreshToken: this.refreshToken }),
        });
        if (res.ok) {
          const data = await res.json();
          const nextRefresh = data.refreshToken || this.refreshToken;
          await this.setTokens(data.token, nextRefresh, data.user || null);
          return 'ok';
        }
        if (res.status === 401 || res.status === 403 || res.status === 400) {
          await this.clearTokens();
          return 'unauthorized';
        }
        return 'network_error';
      } catch (e) {
        console.warn('Token refresh failed (network):', e);
        return 'network_error';
      }
    })();

    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  async logout() {
    const refreshToken = this.refreshToken;
    try {
      if (refreshToken) {
        await fetch(`${API_BASE_URL}/auth/logout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
      }
    } catch {
      // Best-effort server revocation
    } finally {
      await this.clearTokens();
    }
  }

  // --- Auth & User Endpoints ---
  async login(username, password) {
    const data = await this.request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    await this.setTokens(data.token, data.refreshToken, data.user);
    return data;
  }

  async getMe() {
    return this.request('/auth/me');
  }

  async getUsers() {
    return this.request('/auth/users');
  }

  async createUser(userData) {
    return this.request('/auth/users', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
  }

  async deleteUser(id) {
    return this.request(`/auth/users/${id}`, {
      method: 'DELETE',
    });
  }

  async resetUserPassword(id, newPassword) {
    return this.request(`/auth/users/${id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    });
  }

  // --- Services Endpoints ---
  async getServices() {
    return this.request('/services');
  }

  async getService(id) {
    return this.request(`/services/${id}`);
  }

  async getServiceById(id) {
    return this.request(`/services/${id}`);
  }

  async createService(payload) {
    return this.request('/services', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateService(id, payload) {
    return this.request(`/services/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async deleteService(id) {
    return this.request(`/services/${id}`, {
      method: 'DELETE',
    });
  }

  async getServiceTypes() {
    return this.request('/service-types');
  }

  async createServiceType(payload) {
    return this.request('/service-types', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async deleteServiceType(id) {
    return this.request(`/service-types/${id}`, {
      method: 'DELETE',
    });
  }

  async shuffleLineup(serviceId, options = {}) {
    return this.request(`/services/${serviceId}/shuffle`, {
      method: 'POST',
      body: JSON.stringify(options),
    });
  }

  async autoSchedule(serviceId) {
    return this.shuffleLineup(serviceId, { pool: 'available_and_unresponsive' });
  }

  async setWorshipLeader(serviceId, worshipLeaderId, autoRoster = false) {
    return this.request(`/services/${serviceId}/worship-leader`, {
      method: 'POST',
      body: JSON.stringify({ worship_leader_id: worshipLeaderId, auto_roster: autoRoster }),
    });
  }

  async overrideSlot(serviceId, { position_id, role_slot = 'primary', musician_id, notes = '', auto_roster = false }) {
    return this.request(`/services/${serviceId}/assignments/override`, {
      method: 'POST',
      body: JSON.stringify({ position_id, role_slot, musician_id, notes, auto_roster }),
    });
  }

  async manualAssignSlot(serviceId, positionId, musicianId, autoRoster = false) {
    return this.overrideSlot(serviceId, {
      position_id: positionId,
      role_slot: 'primary',
      musician_id: musicianId,
      auto_roster: autoRoster,
    });
  }

  async confirmLineup(serviceId) {
    return this.request(`/services/${serviceId}/assignments/confirm`, {
      method: 'POST',
    });
  }

  async getCandidates(serviceId, positionId) {
    return this.request(`/services/${serviceId}/candidates/${positionId}`);
  }

  async removeServicePosition(serviceId, positionId) {
    return this.request(`/services/${serviceId}/positions/${positionId}`, {
      method: 'DELETE',
    });
  }

  // --- WhatsApp Automation Gateway & Single-Member Notification ---
  async getWhatsAppStatus() {
    return this.request('/services/whatsapp/status');
  }

  async sendWhatsAppNotifyAll(serviceId) {
    return this.request(`/services/${serviceId}/whatsapp-notify-all`, {
      method: 'POST',
    });
  }

  async sendWhatsAppNotifyMember(serviceId, payload) {
    return this.request(`/services/${serviceId}/whatsapp-notify-member`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async broadcastWhatsAppRunSheet(serviceId, groupId) {
    return this.request(`/services/${serviceId}/whatsapp-broadcast`, {
      method: 'POST',
      body: JSON.stringify({ group_id: groupId }),
    });
  }

  // --- In-App WhatsApp Messenger Hub (Strictly Restricted to Admin user Isaac) ---
  async getWhatsAppHubStatus() {
    return this.request('/whatsapp/status');
  }

  async getWhatsAppConversations() {
    return this.request('/whatsapp/conversations');
  }

  async getWhatsAppMessages(jid) {
    return this.request(`/whatsapp/conversations/${encodeURIComponent(jid)}/messages`);
  }

  async sendWhatsAppDirectMessage(payload) {
    return this.request('/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // --- Standalone SongBook Pro Integration (User-Scoped & Online Engine) ---
  async getSongbookStatus() {
    return this.request('/songbook/status');
  }

  async getSongbookMe() {
    return this.request('/songbook/me');
  }

  async getSongbookStats() {
    return this.request('/songbook/stats');
  }

  async getSongbookSongs(params = {}) {
    return this.request(`/songbook/songs${buildQueryString(params)}`);
  }

  async getSongbookSong(id) {
    return this.request(`/songbook/songs/${id}`);
  }

  async createSongbookSong(data) {
    return this.request('/songbook/songs', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateSongbookSong(id, data) {
    return this.request(`/songbook/songs/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async deleteSongbookSong(id) {
    return this.request(`/songbook/songs/${id}`, {
      method: 'DELETE',
    });
  }

  async copySongbookSong(id, data = {}) {
    return this.request(`/songbook/songs/${id}/copy`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getSongbookSetlists(params = {}) {
    return this.request(`/songbook/setlists${buildQueryString(params)}`);
  }

  async getSongbookSetlist(id) {
    return this.request(`/songbook/setlists/${id}`);
  }

  async createSongbookSetlist(data) {
    return this.request('/songbook/setlists', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteSongbookSetlist(id) {
    return this.request(`/songbook/setlists/${id}`, {
      method: 'DELETE',
    });
  }

  async parseSongbookBackup(data) {
    return this.request('/songbook/backup/parse', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async previewSongbookBackup(data) {
    return this.request('/songbook/backup/preview', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async importSongbookBackup(data) {
    return this.request('/songbook/backup/import', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async searchSongbookOnline(params = {}) {
    return this.request(`/songbook/online/search${buildQueryString(params)}`);
  }

  async fetchSongbookOnline(params = {}) {
    return this.request(`/songbook/online/fetch${buildQueryString(params)}`);
  }

  async importSongbookOnline(data) {
    return this.request('/songbook/online/import', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getSongbookSetlistPdf(id) {
    return this.request(`/songbook/setlists/${id}/export/pdf`);
  }

  async getSongbookSongPdf(id) {
    return this.request(`/songbook/songs/${id}/export/pdf`);
  }

  async shareSongbookToMinistry(data) {
    return this.request('/songbook/share-to-ministry', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  getSongbookSetlistSbpUrl(id) {
    return `${this.baseUrl}/songbook/setlists/${id}/export/sbp`;
  }

  getSongbookSongSbpUrl(id) {
    return `${this.baseUrl}/songbook/songs/${id}/export/sbp`;
  }

  getSongbookSetlistProUrl(id) {
    return `${this.baseUrl}/songbook/setlists/${id}/export/propresenter`;
  }

  getSongbookSongProUrl(id) {
    return `${this.baseUrl}/songbook/songs/${id}/export/propresenter`;
  }

  // --- Song History, YouTube, and ProPresenter Wi-Fi ---
  async getSongHistory(id) {
    return this.request(`/songbook/songs/${id}/history`);
  }

  async addSongHistory(id, data) {
    return this.request(`/songbook/songs/${id}/history`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateSongYoutubeUrl(id, youtubeUrl) {
    return this.request(`/songbook/songs/${id}/youtube-url`, {
      method: 'PUT',
      body: JSON.stringify({ youtubeUrl }),
    });
  }

  async searchSongYoutube(id, query = '') {
    const q = query ? `?query=${encodeURIComponent(query)}` : '';
    return this.request(`/songbook/songs/${id}/youtube-search${q}`);
  }

  async getProPresenterConfig() {
    return this.request('/songbook/propresenter/config');
  }

  async updateProPresenterConfig(data) {
    return this.request('/songbook/propresenter/config', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async testProPresenterConnection(data) {
    return this.request('/songbook/propresenter/test', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async pushSetlistToProPresenter(id, data = {}) {
    return this.request(`/songbook/setlists/${id}/push-propresenter`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async discoverProPresenterDevices(params = {}) {
    const q = params?.subnet ? `?subnet=${encodeURIComponent(params.subnet)}` : '';
    return this.request(`/songbook/propresenter/discover${q}`);
  }

  // --- Service Plan (Run Sheet) ---
  async getPlanItems(serviceId) {
    return this.request(`/services/${serviceId}/plan`);
  }

  async addPlanItem(serviceId, itemData) {
    return this.request(`/services/${serviceId}/plan`, {
      method: 'POST',
      body: JSON.stringify(itemData),
    });
  }

  async deletePlanItem(serviceId, itemId) {
    return this.request(`/services/${serviceId}/plan/${itemId}`, {
      method: 'DELETE',
    });
  }

  // --- People Directory ---
  async getMusicians(params = {}) {
    return this.request(`/musicians${buildQueryString(params)}`);
  }

  async getPeople(params = {}) {
    return this.getMusicians(params);
  }

  async getMusician(id) {
    return this.request(`/musicians/${id}`);
  }

  async getPerson(id) {
    return this.getMusician(id);
  }

  async createMusician(musicianData) {
    return this.request('/musicians', {
      method: 'POST',
      body: JSON.stringify(musicianData),
    });
  }

  async createPerson(personData) {
    return this.createMusician(personData);
  }

  async updateMusician(id, musicianData) {
    return this.request(`/musicians/${id}`, {
      method: 'PUT',
      body: JSON.stringify(musicianData),
    });
  }

  async updatePerson(id, personData) {
    return this.updateMusician(id, personData);
  }

  async deleteMusician(id) {
    return this.request(`/musicians/${id}`, {
      method: 'DELETE',
    });
  }

  async deletePerson(id) {
    return this.deleteMusician(id);
  }

  // --- Positions Template ---
  async getPositions() {
    return this.request('/positions');
  }

  async createPosition(positionData) {
    return this.request('/positions', {
      method: 'POST',
      body: JSON.stringify(positionData),
    });
  }

  async updatePosition(id, positionData) {
    return this.request(`/positions/${id}`, {
      method: 'PUT',
      body: JSON.stringify(positionData),
    });
  }

  async deletePosition(id) {
    return this.request(`/positions/${id}`, {
      method: 'DELETE',
    });
  }

  // --- Worship Songs ---
  async getSongs(params = {}) {
    return this.request(`/songs${buildQueryString(params)}`);
  }

  async createSong(songData) {
    return this.request('/songs', {
      method: 'POST',
      body: JSON.stringify(songData),
    });
  }

  async deleteSong(id) {
    return this.request(`/songs/${id}`, {
      method: 'DELETE',
    });
  }

  // --- Church Ministries ---
  async getMinistries(params = {}) {
    return this.request(`/ministries${buildQueryString(params)}`);
  }

  async getMinistry(id) {
    return this.request(`/ministries/${id}`);
  }

  async createMinistry(data) {
    return this.request('/ministries', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateMinistry(id, data) {
    return this.request(`/ministries/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async deleteMinistry(id) {
    return this.request(`/ministries/${id}`, {
      method: 'DELETE',
    });
  }

  // --- Ministry Hub: Stream, Members, Managers & AI Assistant ---
  async getMinistryAnnouncements(ministryId) {
    return this.request(`/ministries/${ministryId}/announcements`);
  }

  async createMinistryAnnouncement(ministryId, data) {
    return this.request(`/ministries/${ministryId}/announcements`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteMinistryAnnouncement(ministryId, announcementId) {
    return this.request(`/ministries/${ministryId}/announcements/${announcementId}`, {
      method: 'DELETE',
    });
  }

  async getMinistryMembers(ministryId) {
    return this.request(`/ministries/${ministryId}/members`);
  }

  async assignMinistryMember(ministryId, data) {
    return this.request(`/ministries/${ministryId}/members`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async removeMinistryMember(ministryId, musicianId) {
    return this.request(`/ministries/${ministryId}/members/${musicianId}`, {
      method: 'DELETE',
    });
  }

  async updateMinistryMemberRole(ministryId, musicianId, role) {
    return this.request(`/ministries/${ministryId}/members/${musicianId}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role }),
    });
  }

  async getMinistryChat(ministryId) {
    return this.request(`/ministries/${ministryId}/chat`);
  }

  async sendMinistryChat(ministryId, payload) {
    const body = typeof payload === 'string' ? { message: payload } : payload;
    return this.request(`/ministries/${ministryId}/chat`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async deleteMinistryChat(ministryId, messageId) {
    return this.request(`/ministries/${ministryId}/chat/${messageId}`, {
      method: 'DELETE',
    });
  }

  // --- Church Community (WhatsApp Community architecture) ---
  async uploadMedia(data) {
    return this.request('/community/upload', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getCommunityAnnouncements() {
    return this.request('/community/announcements');
  }

  async createCommunityAnnouncement(data) {
    return this.request('/community/announcements', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteCommunityAnnouncement(id) {
    return this.request(`/community/announcements/${id}`, {
      method: 'DELETE',
    });
  }

  async getCommunityChat() {
    return this.request('/community/chat');
  }

  async sendCommunityChat(payload) {
    const body = typeof payload === 'string' ? { message: payload } : payload;
    return this.request('/community/chat', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async deleteCommunityChat(id) {
    return this.request(`/community/chat/${id}`, {
      method: 'DELETE',
    });
  }

  // --- Church Social Home Feed & Cross-Posting ---
  async getFeedPosts(params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/feed${query ? `?${query}` : ''}`);
  }

  async createFeedPost(data) {
    return this.request('/feed', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteFeedPost(id) {
    return this.request(`/feed/${id}`, {
      method: 'DELETE',
    });
  }

  async toggleFeedLike(id) {
    return this.request(`/feed/${id}/like`, {
      method: 'POST',
    });
  }

  async getFeedPostLikes(id) {
    return this.request(`/feed/${id}/likes`);
  }

  async getFeedPostComments(id) {
    return this.request(`/feed/${id}/comments`);
  }

  async addFeedPostComment(id, content) {
    return this.request(`/feed/${id}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
  }

  async deleteFeedPostComment(id, commentId) {
    return this.request(`/feed/${id}/comments/${commentId}`, {
      method: 'DELETE',
    });
  }

  // --- Small Groups (Aliases for compatibility) ---
  async getGroups(params = {}) {
    return this.getMinistries(params);
  }

  async createGroup(groupData) {
    return this.createMinistry(groupData);
  }

  async deleteGroup(id) {
    return this.deleteMinistry(id);
  }

  // --- Church Profile, Campuses & Settings ---
  async getChurch() {
    return this.request('/church');
  }

  async updateChurch(churchData) {
    return this.request('/church', {
      method: 'PUT',
      body: JSON.stringify(churchData),
    });
  }

  async getCampuses() {
    return this.request('/church/campuses');
  }

  async getChurchMinistries() {
    return this.request('/church/ministries');
  }

  // --- YouTube Live Stream Automation ---
  async getChurchLiveStatus() {
    return this.request('/church/youtube/live');
  }

  async checkChurchLiveNow() {
    return this.request('/church/youtube/check-now', {
      method: 'POST',
    });
  }

  async manualGoLive(data) {
    return this.request('/church/youtube/manual-live', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async endLiveStream() {
    return this.request('/church/youtube/end-live', {
      method: 'POST',
    });
  }

  async getNotifications() {
    return this.request('/notifications');
  }

  async getAuditLogs(serviceId) {
    return this.request(`/notifications${serviceId ? '?service_id=' + encodeURIComponent(serviceId) : ''}`);
  }

  // --- Public Confirmation ---
  async getPublicService(token) {
    return this.request(`/public/avail/${token}`);
  }

  async getPublicAvailability(token) {
    return this.request(`/public/avail/${token}`);
  }

  async verifyPublicPin(token, musicianId, pin) {
    return this.request(`/public/avail/${token}/verify-pin`, {
      method: 'POST',
      body: JSON.stringify({ musician_id: musicianId, pin }),
    });
  }

  async submitPublicAvailability(token, musicianId, status, claimToken = null, pin = null) {
    return this.request(`/public/avail/${token}`, {
      method: 'POST',
      body: JSON.stringify({ musician_id: musicianId, status, claim_token: claimToken, pin }),
    });
  }

  async submitPublicResponse(token, musicianId, status, claimToken = null, pin = null) {
    return this.submitPublicAvailability(token, musicianId, status, claimToken, pin);
  }

  // Admin Approvals Queue
  async getApprovals(status = 'pending') {
    return this.request(`/approvals?status=${encodeURIComponent(status)}`);
  }

  async approveAction(id, note = '') {
    return this.request(`/approvals/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  }

  async rejectAction(id, note = '') {
    return this.request(`/approvals/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  }

  async approveAllActions(ids = []) {
    return this.request('/approvals/approve-all', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    });
  }

  async getAuditTrail(params = {}) {
    return this.request(`/approvals/audit${buildQueryString(params)}`);
  }

  async undoAuditAction(logId) {
    return this.request(`/approvals/audit/${logId}/undo`, { method: 'POST' });
  }

  async getBlackouts(musicianId) {
    return this.request(`/musicians/${musicianId}/blackouts`);
  }

  async addBlackout(musicianId, data) {
    return this.request(`/musicians/${musicianId}/blackouts`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async removeBlackout(musicianId, blackoutId) {
    return this.request(`/musicians/${musicianId}/blackouts/${blackoutId}`, { method: 'DELETE' });
  }

  async getServiceSwaps(serviceId) {
    return this.request(`/services/${serviceId}/swaps`);
  }

  async createSwapRequest(serviceId, data) {
    return this.request(`/services/${serviceId}/swaps`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async respondToSwap(swapId, data) {
    return this.request(`/services/swaps/${swapId}/respond`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getServiceRehearsal(serviceId) {
    return this.request(`/services/${serviceId}/rehearsal`);
  }

  async saveServiceRehearsal(serviceId, data) {
    return this.request(`/services/${serviceId}/rehearsal`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateRehearsalAttendance(serviceId, data) {
    return this.request(`/services/${serviceId}/rehearsal/attendance`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getAnalyticsOverview() {
    return this.request('/services/analytics/overview');
  }

  async createServiceFromTemplate(data) {
    return this.request('/services/from-template', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getPracticeTracks(songId) {
    return this.request(`/songbook/songs/${songId}/practice-tracks`);
  }

  async addPracticeTrack(songId, data) {
    return this.request(`/songbook/songs/${songId}/practice-tracks`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }
}

export const api = new ApiClient();
export default api;
