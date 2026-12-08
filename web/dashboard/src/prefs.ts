// Per-view preference persistence (work package Phase 2 Part 0 #5): the
// small UI choices a user makes (filters, thresholds) survive reloads via
// localStorage. Namespaced under "myc:" so the key never collides with the
// service worker or anything else on the origin. Deep links take
// precedence: a view reads the hash query first and falls back to the
// stored pref, so a shared URL always wins over stale local state.

const PREFIX = "myc:pref:";

export function loadPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function savePref(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Quota exceeded / private mode / disabled storage -- preferences are
    // best-effort by design, never worth breaking a view over.
  }
}
