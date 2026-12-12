const MAX_FAILS = 5, LOCK_MS = 15 * 60e3, MAX_ENTRIES = 10000;

function createLoginGuard({ now = () => Date.now() } = {}) {
  const map = new Map();
  const keyOf = (ip, username) => `${ip}|${String(username || '').toLowerCase()}`;
  const sweep = () => {
    if (map.size < MAX_ENTRIES) return;
    for (const [k, v] of map) if (v.lockedUntil && v.lockedUntil <= now()) map.delete(k);
    if (map.size >= MAX_ENTRIES) map.clear();
  };
  return {
    retryAfter(ip, username) {
      const e = map.get(keyOf(ip, username));
      if (!e || !e.lockedUntil) return 0;
      if (e.lockedUntil <= now()) { map.delete(keyOf(ip, username)); return 0; }
      return Math.ceil((e.lockedUntil - now()) / 1000);
    },
    fail(ip, username) {
      sweep();
      const k = keyOf(ip, username);
      const e = map.get(k) || { fails: 0, lockedUntil: 0 };
      e.fails += 1;
      if (e.fails >= MAX_FAILS) { e.lockedUntil = now() + LOCK_MS; e.fails = 0; }
      map.set(k, e);
    },
    success(ip, username) { map.delete(keyOf(ip, username)); },
    clear() { map.clear(); },
    _size: () => map.size,
  };
}
module.exports = { createLoginGuard, MAX_FAILS, LOCK_MS, guard: createLoginGuard() };
