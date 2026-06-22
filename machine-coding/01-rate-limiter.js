/**
 * MACHINE CODING: Rate Limiter
 *
 * Build a rate limiter middleware with:
 * - Sliding window algorithm
 * - Per-user/IP limits
 * - Proper HTTP headers (X-RateLimit-*)
 * - In-memory store (extensible to Redis)
 *
 * Run: node 01-rate-limiter.js
 * Test: for i in {1..7}; do curl -s http://localhost:4001/api -H "X-User-ID: user1" | jq; done
 */

const http = require('http');

// ─────────────────────────────────────────────
// CORE: Sliding Window Rate Limiter
// ─────────────────────────────────────────────
class RateLimiter {
  /**
   * @param {number} limit - Max requests per window
   * @param {number} windowMs - Window size in milliseconds
   */
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.store = new Map(); // key → [timestamp, ...]
    this._startCleanup();
  }

  /**
   * Check if request is allowed
   * @returns {{ allowed: boolean, remaining: number, resetAt: number, retryAfterMs: number }}
   */
  check(key) {
    const now = Date.now();
    const windowStart = now - this.windowMs;

    if (!this.store.has(key)) this.store.set(key, []);
    const timestamps = this.store.get(key);

    // Remove timestamps outside the sliding window
    while (timestamps.length > 0 && timestamps[0] <= windowStart) {
      timestamps.shift();
    }

    if (timestamps.length >= this.limit) {
      // Rate limited — tell client when they can retry
      const oldestInWindow = timestamps[0];
      const resetAt = oldestInWindow + this.windowMs;
      return {
        allowed: false,
        remaining: 0,
        resetAt,
        retryAfterMs: resetAt - now,
      };
    }

    timestamps.push(now);
    return {
      allowed: true,
      remaining: this.limit - timestamps.length,
      resetAt: now + this.windowMs,
      retryAfterMs: 0,
    };
  }

  // Periodically remove expired entries to prevent memory bloat
  _startCleanup() {
    setInterval(() => {
      const cutoff = Date.now() - this.windowMs;
      for (const [key, timestamps] of this.store) {
        const valid = timestamps.filter(t => t > cutoff);
        if (valid.length === 0) this.store.delete(key);
        else this.store.set(key, valid);
      }
    }, this.windowMs).unref(); // .unref() = don't prevent process exit
  }
}

// ─────────────────────────────────────────────
// MIDDLEWARE FACTORY
// ─────────────────────────────────────────────
function createRateLimitMiddleware({
  limit = 5,
  windowMs = 60_000,
  keyFn = (req) => req.headers['x-user-id'] || req.socket.remoteAddress,
  message = 'Too many requests',
} = {}) {
  const limiter = new RateLimiter(limit, windowMs);

  return function rateLimitMiddleware(req, res, next) {
    const key = keyFn(req);
    const result = limiter.check(key);

    // Set standard rate limit headers
    res.setHeader('X-RateLimit-Limit', limit);
    res.setHeader('X-RateLimit-Remaining', result.remaining);
    res.setHeader('X-RateLimit-Reset', Math.ceil(result.resetAt / 1000)); // Unix epoch seconds
    res.setHeader('X-RateLimit-Policy', `${limit};w=${windowMs / 1000}`);

    if (!result.allowed) {
      res.setHeader('Retry-After', Math.ceil(result.retryAfterMs / 1000));
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: { code: 'RATE_LIMITED', message },
        retryAfterMs: result.retryAfterMs,
      }));
      return;
    }

    next();
  };
}

// ─────────────────────────────────────────────
// DIFFERENT LIMITS FOR DIFFERENT ROUTES
// ─────────────────────────────────────────────
const generalLimit = createRateLimitMiddleware({ limit: 5, windowMs: 30_000 });
const authLimit    = createRateLimitMiddleware({ limit: 3, windowMs: 60_000, message: 'Too many login attempts' });

// ─────────────────────────────────────────────
// SIMPLE HTTP SERVER (no framework)
// ─────────────────────────────────────────────
function runMiddleware(middlewares, req, res) {
  let i = 0;
  function next() {
    if (i < middlewares.length) middlewares[i++](req, res, next);
  }
  next();
}

const server = http.createServer((req, res) => {
  const url = req.url;

  if (url === '/api') {
    runMiddleware([generalLimit], req, res);
    if (!res.writableEnded) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'API response', remaining: res.getHeader('X-RateLimit-Remaining') }));
    }
  } else if (url === '/auth/login') {
    runMiddleware([authLimit], req, res);
    if (!res.writableEnded) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Login route (stricter limit)' }));
    }
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(4001, () => {
  console.log('Rate limiter server on http://localhost:4001');
  console.log('\nTest — rapid requests get rate limited:');
  console.log('  for i in {1..7}; do');
  console.log('    curl -s http://localhost:4001/api -H "X-User-ID: user1"');
  console.log('  done');
});

// ─────────────────────────────────────────────
// SELF-TEST
// ─────────────────────────────────────────────
const testLimiter = new RateLimiter(3, 1000); // 3 requests per second

console.log('\n--- SELF TEST (3 req/s limit) ---');
for (let i = 1; i <= 5; i++) {
  const result = testLimiter.check('test-user');
  console.log(`Request ${i}: ${result.allowed ? '✅ allowed' : '❌ rate limited'} | remaining: ${result.remaining}`);
}

/**
 * INTERVIEW DISCUSSION POINTS:
 *
 * Q: Why sliding window over fixed window?
 * A: Fixed window has burst problem at boundaries (2x requests possible).
 *    Sliding window gives accurate per-moment limit.
 *
 * Q: How to implement this with Redis (distributed system)?
 * A: Use Redis ZADD (sorted set) with timestamp as score.
 *    ZREMRANGEBYSCORE to remove old entries.
 *    ZCARD to count.
 *    Wrap in Lua script for atomicity.
 *    Example:
 *      ZADD key timestamp timestamp
 *      ZREMRANGEBYSCORE key 0 windowStart
 *      ZCARD key
 *
 * Q: What's the memory complexity?
 * A: O(limit) per user — at most 'limit' timestamps stored
 */
