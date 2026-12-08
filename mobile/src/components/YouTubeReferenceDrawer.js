import React, { useState, useEffect } from 'react';
import {
  Linking,
  Modal,
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Image,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Dimensions,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../api/client';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

export default function YouTubeReferenceDrawer({ visible, song, onClose, onUpdateYoutubeUrl, isDark = false }) {
  const [activeVideoId, setActiveVideoId] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [savingUrl, setSavingUrl] = useState(false);

  function extractVideoId(urlOrId) {
    if (!urlOrId) return '';
    const clean = urlOrId.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(clean)) return clean;
    const match = clean.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([\w-]{11})/);
    return match ? match[1] : '';
  }

  useEffect(() => {
    if (!visible || !song?.id) return;
    setSearchResults([]);
    if (song?.youtubeUrl) {
      const vid = extractVideoId(song.youtubeUrl);
      if (vid) {
        setActiveVideoId(vid);
        setIsSearching(false);
        return;
      }
    }
    setActiveVideoId('');
    handleSearch(undefined, true);
  }, [visible, song?.id, song?.youtubeUrl]);

  async function handleSearch(customQuery, forceSelectFirst = false) {
    setLoadingSearch(true);
    setIsSearching(true);
    try {
      const q = customQuery || `${song?.title || ''} ${song?.artist || ''}`.trim();
      setSearchQuery(q);
      const res = await api.searchSongYoutube(song.id, q);
      const list = res?.results || [];
      setSearchResults(list);
      if ((forceSelectFirst || !activeVideoId) && list.length > 0) {
        setActiveVideoId(list[0].videoId);
      }
    } catch (err) {
      console.warn('YouTube search failed:', err.message);
    } finally {
      setLoadingSearch(false);
    }
  }

  async function handleSaveVideo(videoId) {
    if (!videoId) return;
    setSavingUrl(true);
    try {
      const fullUrl = `https://www.youtube.com/watch?v=${videoId}`;
      await api.updateSongYoutubeUrl(song.id, fullUrl);
      setActiveVideoId(videoId);
      if (onUpdateYoutubeUrl) {
        onUpdateYoutubeUrl(song.id, fullUrl);
      }
      setIsSearching(false);
    } catch (err) {
      console.warn('Save video URL failed:', err.message);
    } finally {
      setSavingUrl(false);
    }
  }

  function handleWebMessage(ev) {
    try {
      const d = JSON.parse(ev.nativeEvent.data);
      if (d?.type === 'yt-error' && d.videoId === activeVideoId) {
        const idx = searchResults.findIndex((r) => r.videoId === activeVideoId);
        const next = searchResults[idx + 1];
        if (next) setActiveVideoId(next.videoId);
      }
    } catch (_) {}
  }

  if (!visible || !song) return null;

  const bg = isDark ? '#0f172a' : '#ffffff';
  const cardBg = isDark ? '#1e293b' : '#f8fafc';
  const text = isDark ? '#f8fafc' : '#0f172a';
  const subText = isDark ? '#94a3b8' : '#64748b';
  const border = isDark ? '#334155' : '#e2e8f0';

  // Base URL for iframe player
  const playerUrl = `https://serve.creativeclicks.art/live-player/${activeVideoId}`;

  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 9999, elevation: 50 }]}>
      <View style={styles.overlay}>
        <View style={[styles.bottomSheet, { backgroundColor: bg, borderColor: border }]}>
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: border, backgroundColor: cardBg }]}>
            <View style={styles.headerLeft}>
              <View style={styles.ytBadge}>
                <Ionicons name="logo-youtube" size={16} color="#ffffff" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.title, { color: text }]} numberOfLines={1}>
                  {song.title}
                </Text>
                <Text style={[styles.subtitle, { color: subText }]}>Original Reference Video</Text>
              </View>
            </View>

            <View style={styles.headerRight}>
              {Boolean(activeVideoId) && (
                <TouchableOpacity
                  onPress={() => Linking.openURL(`https://www.youtube.com/watch?v=${activeVideoId}`)}
                  style={styles.iconBtn}
                >
                  <Ionicons name="open-outline" size={18} color={subText} />
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => setIsSearching(!isSearching)}
                style={[styles.iconBtn, isSearching && { backgroundColor: 'rgba(245, 158, 11, 0.2)' }]}
              >
                <Ionicons name="search" size={18} color={isSearching ? '#f59e0b' : subText} />
              </TouchableOpacity>
              <TouchableOpacity onPress={onClose} style={styles.iconBtn}>
                <Ionicons name="close" size={20} color={subText} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Player View */}
          <View style={styles.playerContainer}>
            {activeVideoId ? (
              <WebView
                key={activeVideoId}
                source={{
                  uri: playerUrl,
                  headers: { Referer: 'https://serve.creativeclicks.art' },
                }}
                originWhitelist={['*']}
                style={styles.webView}
                javaScriptEnabled={true}
                domStorageEnabled={true}
                allowsInlineMediaPlayback={true}
                mediaPlaybackRequiresUserAction={false}
                allowsFullscreenVideo={true}
                mixedContentMode="always"
                userAgent="Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
              />
            ) : (
              <View style={styles.emptyPlayer}>
                <Ionicons name="logo-youtube" size={38} color="#ef4444" />
                <Text style={[styles.emptyText, { color: subText }]}>No video assigned yet</Text>
                <TouchableOpacity
                  onPress={() => handleSearch()}
                  style={styles.searchBtn}
                >
                  <Text style={styles.searchBtnText}>Search YouTube</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Direct Open in YouTube App Action Bar */}
          {Boolean(activeVideoId) && (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 8, backgroundColor: cardBg, borderTopWidth: 1, borderTopColor: border }}>
              <TouchableOpacity
                onPress={() => Linking.openURL(`https://www.youtube.com/watch?v=${activeVideoId}`)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#dc2626', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 }}
              >
                <Ionicons name="logo-youtube" size={15} color="#ffffff" />
                <Text style={{ color: '#ffffff', fontSize: 12, fontWeight: '700' }}>Open in YouTube App</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setIsSearching(!isSearching)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, borderWidth: 1, borderColor: border }}
              >
                <Ionicons name="search" size={14} color={text} />
                <Text style={{ color: text, fontSize: 12, fontWeight: '600' }}>{isSearching ? 'Hide Results' : 'More Videos'}</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Search Drawer */}
          {isSearching && (
            <View style={[styles.searchDrawer, { borderTopColor: border, backgroundColor: cardBg }]}>
              <View style={styles.searchBarRow}>
                <TextInput
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  onSubmitEditing={() => handleSearch(searchQuery)}
                  placeholder="Search song title or artist..."
                  placeholderTextColor={subText}
                  style={[styles.searchInput, { backgroundColor: bg, borderColor: border, color: text }]}
                />
                <TouchableOpacity
                  onPress={() => handleSearch(searchQuery)}
                  disabled={loadingSearch}
                  style={styles.searchSubmitBtn}
                >
                  {loadingSearch ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <Ionicons name="search" size={16} color="#ffffff" />
                  )}
                </TouchableOpacity>
              </View>

              <ScrollView style={styles.resultsScroll} nestedScrollEnabled>
                {searchResults.map((item) => {
                  const isCurrent = item.videoId === activeVideoId;
                  return (
                    <TouchableOpacity
                      key={item.videoId}
                      onPress={() => setActiveVideoId(item.videoId)}
                      style={[
                        styles.resultItem,
                        { borderColor: border },
                        isCurrent && { backgroundColor: 'rgba(245, 158, 11, 0.15)', borderColor: '#f59e0b' },
                      ]}
                    >
                      <Image source={{ uri: item.thumbnail }} style={styles.thumb} />
                      <View style={{ flex: 1, paddingHorizontal: 8 }}>
                        <Text style={[styles.itemTitle, { color: text }]} numberOfLines={1}>
                          {item.title}
                        </Text>
                        <Text style={[styles.itemChannel, { color: subText }]} numberOfLines={1}>
                          {item.channelTitle}
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPress={() => handleSaveVideo(item.videoId)}
                        disabled={savingUrl}
                        style={[
                          styles.saveBtn,
                          isCurrent ? { backgroundColor: '#f59e0b' } : { backgroundColor: cardBg },
                        ]}
                      >
                        <Ionicons
                          name={isCurrent ? 'checkmark' : 'bookmark-outline'}
                          size={14}
                          color={isCurrent ? '#ffffff' : text}
                        />
                      </TouchableOpacity>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  bottomSheet: {
    width: '100%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    overflow: 'hidden',
    maxHeight: '90%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 10,
    marginRight: 10,
  },
  ytBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#dc2626',
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  subtitle: {
    fontSize: 11,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBtn: {
    padding: 6,
    borderRadius: 8,
  },
  playerContainer: {
    width: '100%',
    height: (SCREEN_WIDTH * 9) / 16,
    backgroundColor: '#000000',
  },
  webView: {
    flex: 1,
    backgroundColor: '#000000',
  },
  emptyPlayer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  emptyText: {
    fontSize: 12,
    marginTop: 6,
    marginBottom: 12,
  },
  searchBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#dc2626',
  },
  searchBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  searchDrawer: {
    padding: 12,
    borderTopWidth: 1,
    maxHeight: 240,
  },
  searchBarRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  searchInput: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 12,
  },
  searchSubmitBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#dc2626',
    justifyContent: 'center',
    alignItems: 'center',
  },
  resultsScroll: {
    maxHeight: 180,
  },
  resultItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 6,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 6,
  },
  thumb: {
    width: 48,
    height: 32,
    borderRadius: 6,
  },
  itemTitle: {
    fontSize: 11,
    fontWeight: '600',
  },
  itemChannel: {
    fontSize: 10,
    marginTop: 2,
  },
  saveBtn: {
    padding: 6,
    borderRadius: 8,
  },
});
