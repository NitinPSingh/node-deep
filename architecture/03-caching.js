/**
 * TOPIC: Caching Strategies
 *
 * Strategies:
 *  1. Cache-aside (Lazy Loading)  — check cache first, load on miss
 *  2. Write-through               — write to cache + DB simultaneously
 *  3. Write-behind (Write-back)   — write to cache, async to DB
 *  4. Read-through                — cache layer handles DB reads
 *  5. Refresh-ahead               — proactively refresh before expiry
 */

// ─────────────────────────────────────────────
// 1. IN-MEMORY LRU CACHE (without Redis)
// ─────────────────────────────────────────────
// LRU = Least Recently Used — evicts items not used recently
class LRUCache {
  constructor(capacity) {
    this.capacity = capacity;
    this.map = new Map(); // Map preserves insertion order — perfect for LRU
    // Map.keys() iteration = oldest first
  }

  get(key) {
    if (!this.map.has(key)) return null;

    const { value, expiresAt } = this.map.get(key);

    if (expiresAt && Date.now() > expiresAt) {
      this.map.delete(key); // expired — treat as miss
      return null;
    }

    // Move to end (most recently used)
    this.map.delete(key);
    this.map.set(key, { value, expiresAt });
    return value;
  }

  set(key, value, ttlMs = null) {
    if (this.map.has(key)) this.map.delete(key); // remove to re-insert at end
    else if (this.map.size >= this.capacity) {
      // Evict least recently used (first item in Map)
      const lruKey = this.map.keys().next().value;
      console.log(`[LRU] evicting: ${lruKey}`);
      this.map.delete(lruKey);
    }

    this.map.set(key, {
      value,
      expiresAt: ttlMs ? Date.now() + ttlMs : null,
    });
  }

  delete(key) { this.map.delete(key); }
  has(key) { return !!this.get(key); }
  size() { return this.map.size; }
}

// Test LRU
console.log('--- LRU CACHE ---');
const lru = new LRUCache(3);
lru.set('a', 1);
lru.set('b', 2);
lru.set('c', 3);
lru.get('a');             // access 'a' — moves to most recent
lru.set('d', 4);          // evicts 'b' (least recently used)
console.log(lru.get('b')); // null — evicted
console.log(lru.get('a')); // 1 — still there

// TTL test
lru.set('temp', 'expires-soon', 100); // 100ms TTL
setTimeout(() => {
  console.log('[TTL] after 150ms:', lru.get('temp')); // null — expired
}, 150);

// ─────────────────────────────────────────────
// 2. CACHE-ASIDE (LAZY LOADING) PATTERN
// ─────────────────────────────────────────────
const cache = new LRUCache(100);

async function getUserById(id) {
  const cacheKey = `user:${id}`;

  // 1. Check cache first
  const cached = cache.get(cacheKey);
  if (cached) {
    console.log(`[cache] HIT for user:${id}`);
    return cached;
  }

  // 2. Cache miss — fetch from DB
  console.log(`[cache] MISS for user:${id} — fetching from DB`);
  const user = await fetchFromDB(id); // simulate DB call

  // 3. Store in cache with TTL
  if (user) cache.set(cacheKey, user, 5 * 60 * 1000); // 5 min TTL

  return user;
}

// ─────────────────────────────────────────────
// 3. WRITE-THROUGH — consistent cache + DB
// ─────────────────────────────────────────────
async function updateUser(id, updates) {
  // 1. Write to DB
  const updated = await writeToDb(id, updates);

  // 2. Update cache immediately (consistent)
  cache.set(`user:${id}`, updated, 5 * 60 * 1000);

  return updated;
}

// ─────────────────────────────────────────────
// 4. CACHE INVALIDATION — the hard part
// ─────────────────────────────────────────────
async function deleteUser(id) {
  await deleteFromDb(id);
  cache.delete(`user:${id}`);           // invalidate specific key

  // Also invalidate list caches (they may contain this user)
  // Simple approach: use tags / dependency tracking
}

// ─────────────────────────────────────────────
// 5. STAMPEDE PROTECTION (Cache Dog-pile)
// ─────────────────────────────────────────────
// Problem: cache expires → 100 requests all hit DB simultaneously
// Solution: single-flight — only one fetch in-flight, others wait

class SingleFlight {
  constructor() {
    this.inflight = new Map(); // key → Promise
  }

  async do(key, fn) {
    // If a fetch is already in-flight for this key, share its Promise
    if (this.inflight.has(key)) {
      console.log(`[singleflight] sharing in-flight request for: ${key}`);
      return this.inflight.get(key);
    }

    const promise = fn().finally(() => {
      this.inflight.delete(key); // cleanup when done
    });

    this.inflight.set(key, promise);
    return promise;
  }
}

const sf = new SingleFlight();

async function getUserSafe(id) {
  const cacheKey = `user:${id}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  // Only one DB call regardless of how many callers
  return sf.do(cacheKey, async () => {
    const user = await fetchFromDB(id);
    if (user) cache.set(cacheKey, user, 5 * 60 * 1000);
    return user;
  });
}

// ─────────────────────────────────────────────
// 6. MEMOIZATION — function-level caching
// ─────────────────────────────────────────────
function memoize(fn, keyFn = (...args) => JSON.stringify(args), ttlMs = null) {
  const cache = new Map();

  return async function(...args) {
    const key = keyFn(...args);

    if (cache.has(key)) {
      const { value, expiresAt } = cache.get(key);
      if (!expiresAt || Date.now() < expiresAt) {
        return value; // cache hit
      }
      cache.delete(key); // expired
    }

    const result = await fn.apply(this, args);
    cache.set(key, { value: result, expiresAt: ttlMs ? Date.now() + ttlMs : null });
    return result;
  };
}

const memoizedFetch = memoize(fetchFromDB, (id) => `user:${id}`, 60_000);

// ─────────────────────────────────────────────
// DEMO
// ─────────────────────────────────────────────
function fetchFromDB(id) {
  return new Promise(resolve =>
    setTimeout(() => resolve({ id, name: `User ${id}`, email: `user${id}@example.com` }), 50)
  );
}
function writeToDb(id, updates) {
  return new Promise(resolve =>
    setTimeout(() => resolve({ id, ...updates }), 30)
  );
}
function deleteFromDb(id) {
  return new Promise(resolve => setTimeout(resolve, 20));
}

(async () => {
  console.log('\n--- CACHE-ASIDE DEMO ---');
  await getUserById(1); // MISS
  await getUserById(1); // HIT
  await getUserById(2); // MISS

  console.log('\n--- SINGLE FLIGHT DEMO ---');
  // Simulate 3 concurrent requests for same key hitting empty cache
  await Promise.all([
    getUserSafe(3),
    getUserSafe(3), // shares the same in-flight request
    getUserSafe(3),
  ]);
})();

/**
 * CACHE STRATEGIES COMPARISON:
 *
 * Cache-aside:   App manages reads/writes manually. Simple. Stale on write.
 * Write-through: Cache+DB written together. Consistent. Writes are slower.
 * Write-behind:  Cache written immediately, DB async. Fast writes. Risk of loss.
 * Read-through:  Cache layer fetches from DB on miss. Transparent to app.
 * Refresh-ahead: Proactively refresh before TTL expires. Low latency, complex.
 *
 * IN PRODUCTION (Redis):
 *   GET/SET with EX for TTL
 *   SETNX for distributed locks / stampede prevention
 *   Pipeline commands for bulk operations
 *   Redis keyspace notifications for cache invalidation events
 */
