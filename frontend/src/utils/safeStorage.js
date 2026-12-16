const isQuotaExceededError = (error) => {
  if (!error) return false;
  return error.name === 'QuotaExceededError'
    || error.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    || error.code === 22
    || error.code === 1014;
};

export const clearOptionalCacheStorage = () => {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('litegame_cache_')) keys.push(key);
    }
    keys.forEach(key => localStorage.removeItem(key));
  } catch (error) {
    // ignore storage cleanup failures
  }
};

export const safeSetLocalStorage = (key, value) => {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (error) {
    if (!isQuotaExceededError(error)) return false;
    // 游戏存档占满 localStorage 时，先清理可重新拉取的大厅列表缓存，再重试。
    clearOptionalCacheStorage();
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (retryError) {
      return false;
    }
  }
};
