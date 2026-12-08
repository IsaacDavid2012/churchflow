const https = require('https');

// Simple in-memory cache with 1-hour TTL
const searchCache = new Map();
const CACHE_TTL_MS = 60 * 60 * 1000;

/**
 * Search YouTube for song matches.
 * Prioritizes official API if apiKey is provided, otherwise falls back to fast HTML scraping.
 * @param {string} query
 * @param {string} [apiKey]
 * @returns {Promise<Array<{ videoId: string, title: string, channelTitle: string, thumbnail: string, url: string }>>}
 */
async function searchYouTube(query, apiKey = null) {
  if (!query || typeof query !== 'string' || !query.trim()) {
    return [];
  }

  const cleanQuery = query.trim();
  const cacheKey = cleanQuery.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.results;
  }

  let results = [];

  // Try official API if key provided
  if (apiKey) {
    try {
      results = await searchWithApiKey(cleanQuery, apiKey);
    } catch (err) {
      console.warn('[YouTubeSearch] API Key search failed, falling back to scraper:', err.message);
    }
  }

  // Fallback to fast page scraping
  if (!results || results.length === 0) {
    try {
      results = await searchWithScraper(cleanQuery);
    } catch (err) {
      console.error('[YouTubeSearch] Scraper search failed:', err.message);
    }
  }

  // Mark which results can actually be embedded (oEmbed returns 401/403 when embedding is disabled)
  if (results && results.length > 0) {
    results = await Promise.all(results.map(async (r) => {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2500);
        const resp = await fetch(
          `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${r.videoId}&format=json`,
          { signal: ctrl.signal }
        );
        clearTimeout(t);
        if (resp.ok) {
          const meta = await resp.json().catch(() => null);
          return {
            ...r,
            title: meta?.title || r.title,
            channelTitle: meta?.author_name || r.channelTitle,
            embeddable: true,
          };
        }
        return { ...r, embeddable: false };
      } catch (_) {
        return { ...r, embeddable: true }; // unknown -> allow
      }
    }));
    results = [...results.filter((r) => r.embeddable), ...results.filter((r) => !r.embeddable)];
  }

  // Cache up to 100 queries
  if (searchCache.size > 100) {
    const firstKey = searchCache.keys().next().value;
    searchCache.delete(firstKey);
  }
  searchCache.set(cacheKey, { timestamp: Date.now(), results });

  return results;
}

function searchWithApiKey(query, apiKey) {
  return new Promise((resolve, reject) => {
    const q = encodeURIComponent(query + ' worship song');
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=5&q=${q}&key=${apiKey}`;

    const req = https.get(url, { timeout: 7000 }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.error) {
            return reject(new Error(parsed.error.message || 'YouTube API error'));
          }
          const items = (parsed.items || []).map(item => ({
            videoId: item.id?.videoId,
            title: item.snippet?.title || '',
            channelTitle: item.snippet?.channelTitle || '',
            thumbnail: item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url || `https://i.ytimg.com/vi/${item.id?.videoId}/mqdefault.jpg`,
            url: `https://www.youtube.com/watch?v=${item.id?.videoId}`,
          })).filter(v => !!v.videoId);
          resolve(items);
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.abort();
      reject(new Error('YouTube API request timed out'));
    });
  });
}

function searchWithScraper(query) {
  return new Promise((resolve, reject) => {
    const q = encodeURIComponent(query + ' worship song');
    const url = `https://www.youtube.com/results?search_query=${q}`;

    const req = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      timeout: 8000,
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        const matches = [];
        const idx = data.indexOf('var ytInitialData = ');
        if (idx !== -1) {
          const rest = data.slice(idx + 'var ytInitialData = '.length);
          const endIdx = rest.indexOf(';</script>');
          if (endIdx !== -1) {
            try {
              const parsed = JSON.parse(rest.slice(0, endIdx));
              const sections = parsed.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
              const items = sections.find(s => s.itemSectionRenderer)?.itemSectionRenderer?.contents || [];
              for (const item of items) {
                const v = item.videoRenderer;
                if (v && v.videoId) {
                  matches.push({
                    videoId: v.videoId,
                    title: v.title?.runs?.map(r => r.text).join('') || '',
                    channelTitle: v.ownerText?.runs?.[0]?.text || '',
                    thumbnail: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
                    url: `https://www.youtube.com/watch?v=${v.videoId}`,
                  });
                  if (matches.length >= 6) break;
                }
              }
            } catch (err) {
              console.warn('[YouTubeSearch] ytInitialData parse warning:', err.message);
            }
          }
        }

        // Fallback regex if ytInitialData didn't yield items
        if (matches.length === 0) {
          const idMatches = [...data.matchAll(/\/watch\?v=([a-zA-Z0-9_-]{11})/g)].map(m => m[1]);
          const uniqueIds = [...new Set(idMatches)].slice(0, 5);
          for (const vid of uniqueIds) {
            matches.push({
              videoId: vid,
              title: `${query} (YouTube Match)`,
              channelTitle: 'YouTube',
              thumbnail: `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`,
              url: `https://www.youtube.com/watch?v=${vid}`,
            });
          }
        }

        resolve(matches);
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.abort();
      reject(new Error('YouTube search request timed out'));
    });
  });
}

module.exports = {
  searchYouTube,
};
