import React, { useState, useEffect } from 'react';
import { X, Minimize2, Maximize2, ExternalLink, Search, Check, RefreshCw, Play } from 'lucide-react';
import { api } from '../api';

function YoutubeIcon({ className = "w-4 h-4" }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
    </svg>
  );
}

export default function YouTubeReferencePopup({ song, onClose, onUpdateYoutubeUrl }) {
  const [isMinimized, setIsMinimized] = useState(false);
  const [activeVideoId, setActiveVideoId] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [savingUrl, setSavingUrl] = useState(false);

  // Extract video ID from youtube url or string
  function extractVideoId(urlOrId) {
    if (!urlOrId) return '';
    const clean = urlOrId.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(clean)) return clean;
    const match = clean.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([\w-]{11})/);
    return match ? match[1] : '';
  }

  useEffect(() => {
    if (!song?.id) return;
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
  }, [song?.id, song?.youtubeUrl]);

  async function handleSearch(customQuery, forceSelectFirst = false) {
    setLoadingSearch(true);
    setIsSearching(true);
    try {
      const q = customQuery || `${song.title || ''} ${song.artist || ''}`.trim();
      setSearchQuery(q);
      const res = await api.searchSongYoutube(song.id, q);
      const list = res?.results || [];
      setSearchResults(list);
      if ((forceSelectFirst || !activeVideoId) && list.length > 0) {
        setActiveVideoId(list[0].videoId);
      }
    } catch (err) {
      console.error('YouTube search failed:', err);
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
      console.error('Save YouTube URL failed:', err);
    } finally {
      setSavingUrl(false);
    }
  }

  // Auto-advance to the next search result when a video can't be embedded
  const [playerError, setPlayerError] = useState(false);
  useEffect(() => {
    setPlayerError(false);
  }, [activeVideoId]);
  useEffect(() => {
    function onMsg(ev) {
      const d = ev.data;
      if (!d || d.type !== 'yt-error' || d.videoId !== activeVideoId) return;
      const idx = searchResults.findIndex((r) => r.videoId === activeVideoId);
      const next = searchResults[idx + 1];
      if (next) setActiveVideoId(next.videoId);
      else setPlayerError(true);
    }
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [activeVideoId, searchResults]);

  if (!song) return null;

  return (
    <div
      className={`fixed z-50 transition-all duration-200 select-none shadow-2xl ${
        isMinimized
          ? 'bottom-6 right-6 w-72 rounded-2xl bg-slate-900 border border-slate-700 overflow-hidden'
          : 'bottom-6 right-6 w-[420px] max-w-[calc(100vw-2rem)] rounded-2xl bg-slate-900 border border-slate-700/80 overflow-hidden'
      }`}
    >
      {/* Top Header Bar */}
      <div className="px-3.5 py-2.5 bg-slate-800/90 border-b border-slate-700/60 flex items-center justify-between text-xs font-semibold text-slate-200">
        <div className="flex items-center gap-2 truncate">
          <div className="w-5 h-5 rounded bg-red-600 flex items-center justify-center text-white shrink-0">
            <YoutubeIcon className="w-3.5 h-3.5" />
          </div>
          <span className="truncate">{song.title}</span>
          <span className="text-[10px] text-slate-400 font-normal shrink-0">Original Ref</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {activeVideoId && (
            <a
              href={`https://www.youtube.com/watch?v=${activeVideoId}`}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in YouTube"
              className="p-1 rounded hover:bg-slate-700 text-slate-300 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          <button
            onClick={() => setIsSearching(!isSearching)}
            title="Search alternative version"
            className={`p-1 rounded hover:bg-slate-700 text-slate-300 transition-colors ${
              isSearching ? 'text-amber-400 bg-slate-700' : ''
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setIsMinimized(!isMinimized)}
            title={isMinimized ? 'Expand player' : 'Minimize player'}
            className="p-1 rounded hover:bg-slate-700 text-slate-300 transition-colors"
          >
            {isMinimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={onClose}
            title="Close player"
            className="p-1 rounded hover:bg-slate-700 text-slate-300 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      {!isMinimized && (
        <div>
          {/* Video Player */}
          {activeVideoId ? (
            <div className="w-full aspect-video bg-black relative">
              <iframe
                key={activeVideoId}
                src={`/player/${activeVideoId}`}
                title="Original Song Reference"
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            </div>
          ) : (
            <div className="w-full aspect-video bg-black flex flex-col items-center justify-center p-6 text-center text-slate-400">
              <YoutubeIcon className="w-10 h-10 text-red-500/60 mb-2" />
              <p className="text-xs mb-3">No reference video assigned yet</p>
              <button
                onClick={() => handleSearch()}
                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Search className="w-3.5 h-3.5" /> Search YouTube
              </button>
            </div>
          )}

          {activeVideoId && (
            <div className="px-3 py-2 bg-slate-800/90 border-t border-slate-700/70 flex items-center justify-between gap-2">
              <a
                href={`https://www.youtube.com/watch?v=${activeVideoId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open in YouTube</span>
              </a>
              <button
                onClick={() => setIsSearching(!isSearching)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{isSearching ? 'Hide Results' : 'More Videos'}</span>
              </button>
            </div>
          )}

          {/* Search & Version Picker Drawer */}
          {isSearching && (
            <div className="p-3 bg-slate-800/95 border-t border-slate-700/80 max-h-56 overflow-y-auto">
              <div className="flex gap-1.5 mb-2.5">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSearch(searchQuery)}
                  placeholder="Search song title or artist..."
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500"
                />
                <button
                  onClick={() => handleSearch(searchQuery)}
                  disabled={loadingSearch}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-medium flex items-center justify-center"
                >
                  {loadingSearch ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                </button>
              </div>

              {/* Candidate Video Items */}
              <div className="space-y-1.5">
                {searchResults.map((item) => {
                  const isCurrent = item.videoId === activeVideoId;
                  return (
                    <div
                      key={item.videoId}
                      onClick={() => setActiveVideoId(item.videoId)}
                      className={`flex items-center gap-2 p-1.5 rounded-lg cursor-pointer transition-all ${
                        isCurrent
                          ? 'bg-amber-500/20 border border-amber-500/40 text-amber-300'
                          : 'hover:bg-slate-700/60 text-slate-300'
                      }`}
                    >
                      <img
                        src={item.thumbnail}
                        alt=""
                        className="w-12 h-8 rounded object-cover shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] font-medium leading-tight truncate">{item.title}</p>
                        <p className="text-[9px] text-slate-400 truncate">{item.channelTitle}</p>
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSaveVideo(item.videoId);
                        }}
                        disabled={savingUrl}
                        title="Set as permanent song reference"
                        className={`p-1 rounded text-[10px] font-bold ${
                          isCurrent
                            ? 'text-amber-400 hover:bg-amber-500/30'
                            : 'text-slate-400 hover:text-white hover:bg-slate-600'
                        }`}
                      >
                        {isCurrent ? <Check className="w-3.5 h-3.5" /> : 'Set'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
