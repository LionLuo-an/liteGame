import { safeSetLocalStorage } from './safeStorage';

const withCacheBuster = (url) => {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}_t=${Date.now()}`;
};

export const getUserCacheKeys = (userId) => {
  const uid = userId ? String(userId) : 'anon';
  return {
    gamesList: `litegame_cache_games_list_${uid}`,
    gamesStats: `litegame_cache_games_stats_${uid}`,
    categoriesList: `litegame_cache_categories_list_${uid}`,
    categoriesStats: `litegame_cache_categories_stats_${uid}`
  };
};

export const CACHE_KEYS = getUserCacheKeys('anon');

const normalizeStats = (stats) => ({
  count: Number(stats?.count || 0),
  last_updated: Number(stats?.last_updated || 0)
});

export const readCachedJson = (key, fallback = null) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (error) {
    return fallback;
  }
};

export const writeCachedJson = (key, value) => {
  try {
    return safeSetLocalStorage(key, JSON.stringify(value));
  } catch (error) {
    console.warn(`Failed to write cache for ${key}`, error);
    return false;
  }
};

export const removeCachedKeys = (...keys) => {
  keys.filter(Boolean).forEach(key => localStorage.removeItem(key));
};

export const statsChanged = (cachedStats, latestStats) => {
  if (!cachedStats || !latestStats) return true;
  return Number(cachedStats.count || 0) !== Number(latestStats.count || 0)
    || Number(cachedStats.last_updated || 0) !== Number(latestStats.last_updated || 0);
};

const sortGames = (games) => {
  return [...games].sort((a, b) => {
    const sortDiff = Number(a?.sort_order || 0) - Number(b?.sort_order || 0);
    if (sortDiff !== 0) return sortDiff;
    return Number(b?.created_at || 0) - Number(a?.created_at || 0);
  });
};

export const mergeGameChanges = (cachedGames, changes) => {
  const currentGames = Array.isArray(cachedGames) ? cachedGames : [];
  const nextMap = new Map(currentGames.map(game => [game.id, game]));
  const upserts = Array.isArray(changes?.upserts) ? changes.upserts : [];
  const removedIds = Array.isArray(changes?.removed_ids) ? changes.removed_ids : [];

  upserts.forEach(game => {
    if (game && game.id !== undefined && game.id !== null) {
      nextMap.set(game.id, game);
    }
  });

  removedIds.forEach(id => {
    nextMap.delete(id);
  });

  return sortGames(Array.from(nextMap.values()));
};

export async function loadVersionedList({
  fetchWithAuth,
  listUrl,
  statsUrl,
  listCacheKey,
  statsCacheKey,
  fallback = []
}) {
  const cachedList = readCachedJson(listCacheKey, null);
  const cachedStats = readCachedJson(statsCacheKey, null);
  let latestStats = null;

  try {
    const statsRes = await fetchWithAuth(withCacheBuster(statsUrl));
    if (statsRes.ok) {
      latestStats = normalizeStats(await statsRes.json());
    }
  } catch (error) {
    latestStats = null;
  }

  const hasCachedList = Array.isArray(cachedList);
  const shouldFetchList = !hasCachedList || !latestStats || statsChanged(cachedStats, latestStats);

  if (!shouldFetchList && hasCachedList) {
    return {
      data: cachedList,
      stats: latestStats,
      usedCache: true,
      updated: false
    };
  }

  try {
    const listRes = await fetchWithAuth(withCacheBuster(listUrl));
    if (listRes.ok) {
      const data = await listRes.json();
      writeCachedJson(listCacheKey, data);
      if (latestStats) {
        writeCachedJson(statsCacheKey, latestStats);
      } else {
        removeCachedKeys(statsCacheKey);
      }
      return {
        data,
        stats: latestStats,
        usedCache: false,
        updated: true
      };
    }
  } catch (error) {
    // Ignore and fall back to cache below.
  }

  return {
    data: hasCachedList ? cachedList : fallback,
    stats: cachedStats,
    usedCache: hasCachedList,
    updated: false
  };
}

export async function loadVersionedGameList({
  fetchWithAuth,
  listUrl,
  statsUrl,
  changesUrl,
  listCacheKey,
  statsCacheKey,
  fallback = []
}) {
  const cachedGames = readCachedJson(listCacheKey, null);
  const cachedStats = readCachedJson(statsCacheKey, null);
  let latestStats = null;

  try {
    const statsRes = await fetchWithAuth(withCacheBuster(statsUrl));
    if (statsRes.ok) {
      latestStats = normalizeStats(await statsRes.json());
    }
  } catch (error) {
    latestStats = null;
  }

  const hasCachedList = Array.isArray(cachedGames);
  const shouldFetch = !hasCachedList || !latestStats || statsChanged(cachedStats, latestStats);

  if (!shouldFetch && hasCachedList) {
    return {
      data: cachedGames,
      stats: latestStats,
      usedCache: true,
      updated: false,
      mode: 'cache'
    };
  }

  if (hasCachedList && latestStats && cachedStats && changesUrl) {
    try {
      const changesRes = await fetchWithAuth(withCacheBuster(`${changesUrl}?since=${cachedStats.last_updated || 0}`));
      if (changesRes.ok) {
        const changes = await changesRes.json();
        const mergedGames = mergeGameChanges(cachedGames, changes);
        writeCachedJson(listCacheKey, mergedGames);
        writeCachedJson(statsCacheKey, latestStats);
        return {
          data: mergedGames,
          stats: latestStats,
          usedCache: false,
          updated: true,
          mode: 'delta'
        };
      }
    } catch (error) {
      // Fall through to full list fetch.
    }
  }

  try {
    const listRes = await fetchWithAuth(withCacheBuster(listUrl));
    if (listRes.ok) {
      const data = await listRes.json();
      writeCachedJson(listCacheKey, data);
      if (latestStats) {
        writeCachedJson(statsCacheKey, latestStats);
      } else {
        removeCachedKeys(statsCacheKey);
      }
      return {
        data,
        stats: latestStats,
        usedCache: false,
        updated: true,
        mode: 'full'
      };
    }
  } catch (error) {
    // Ignore and fall back to cache below.
  }

  return {
    data: hasCachedList ? cachedGames : fallback,
    stats: cachedStats,
    usedCache: hasCachedList,
    updated: false,
    mode: 'fallback'
  };
}

export async function forceRefreshVersionedList({
  fetchWithAuth,
  listUrl,
  statsUrl,
  listCacheKey,
  statsCacheKey
}) {
  const [statsRes, listRes] = await Promise.all([
    fetchWithAuth(withCacheBuster(statsUrl)),
    fetchWithAuth(withCacheBuster(listUrl))
  ]);

  if (!listRes.ok) {
    throw new Error(`Failed to refresh list from ${listUrl}`);
  }

  const data = await listRes.json();
  writeCachedJson(listCacheKey, data);

  if (statsRes.ok) {
    const stats = normalizeStats(await statsRes.json());
    writeCachedJson(statsCacheKey, stats);
    return { data, stats };
  }

  removeCachedKeys(statsCacheKey);
  return { data, stats: null };
}
