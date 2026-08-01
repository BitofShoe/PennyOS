/** Shared product policy for dependency-free Penny desktop animation features. */
export const PENNY_ANIMATION_DEFAULT_ENABLED = true;

function queryParams(windowRef) {
  try { return new URLSearchParams(windowRef?.location?.search || ''); } catch { return new URLSearchParams(); }
}

export function isPennyAnimationFeatureEnabled(windowRef = globalThis.window, featureParam = '', { globalFlag = '', aliases = [] } = {}) {
  if (globalFlag && windowRef?.[globalFlag] === true) return true;
  const query = queryParams(windowRef);
  const explicit = query.get(featureParam);
  if (explicit === '0') return false;
  if (explicit === '1' || aliases.some((alias) => query.get(alias) === '1')) return true;
  return PENNY_ANIMATION_DEFAULT_ENABLED;
}
