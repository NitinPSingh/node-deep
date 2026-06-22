/**
 * TOPIC: Rate Limiting
 *
 * Algorithms:
 *  1. Fixed Window   — simple but burst problem at window boundaries
 *  2. Sliding Window — accurate, more memory
 *  3. Token Bucket   — allows bursts up to bucket size, smooth avg
 *  4. Leaky Bucket   — constant output rate, queues excess requests
 *
 * Run: node 02-rate-limiting.js
 */

// ─────────────────────────────────────────────
// 1. FIXED WINDOW — simple counter per time window
// ─────────────────────────────────────────────
class FixedWindowLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;           // max requests per window
    this.windowMs = windowMs;
    this.counters = new Map();    // key → { count, windowStart }
  }

  isAllowed(key) {
    const now = Date.now();
    const entry = this.counters.get(key);

    if (!entry || now - entry.windowStart >= this.windowMs) {
      // New window
      this.counters.set(key, { count: 1, windowStart: now });
      return { allowed: true, remaining: this.limit - 1, resetAt: now + this.windowMs };
    }

    if (entry.count >= this.limit) {
      return { allowed: false, remaining: 0, resetAt: entry.windowStart + this.windowMs };
    }

    entry.count++;
    return { allowed: true, remaining: this.limit - entry.count, resetAt: entry.windowStart + this.windowMs };
  }

  // PROBLEM: at window boundary, a client can send limit*2 requests
  // (limit at end of window + limit at start of next window)
}

// ─────────────────────────────────────────────
// 2. SLIDING WINDOW LOG — accurate, stores timestamps
// ─────────────────────────────────────────────
class SlidingWindowLogLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.logs = new Map(); // key → [timestamp, ...]
  }

  isAllowed(key) {
    const now = Date.now();
    const windowStart = now - this.windowMs;

    if (!this.logs.has(key)) this.logs.set(key, []);
    const timestamps = this.logs.get(key);

    // Remove old entries outside the window
    while (timestamps.length > 0 && timestamps[0] <= windowStart) {
      timestamps.shift();
    }

    if (timestamps.length >= this.limit) {
      const resetAt = timestamps[0] + this.windowMs;
      return { allowed: false, remaining: 0, resetAt };
    }

    timestamps.push(now);
    return { allowed: true, remaining: this.limit - timestamps.length, resetAt: now + this.windowMs };
  }
}

// ─────────────────────────────────────────────
// 3. SLIDING WINDOW COUNTER — compromise: accurate + memory efficient
// ─────────────────────────────────────────────
class SlidingWindowCounterLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.buckets = new Map(); // key → { prevCount, prevStart, currCount, currStart }
  }

  isAllowed(key) {
    const now = Date.now();
    const windowStart = now - this.windowMs;

    let entry = this.buckets.get(key);
    if (!entry) {
      entry = { prevCount: 0, prevStart: now - this.windowMs, currCount: 0, currStart: now };
      this.buckets.set(key, entry);
    }

    // Roll over if current window expired
    if (now - entry.currStart >= this.windowMs) {
      entry.prevCount = entry.currCount;
      entry.prevStart = entry.currStart;
      entry.currCount = 0;
      entry.currStart = now;
    }

    // Estimate: weight previous window by how much it overlaps
    const elapsedInCurrent = now - entry.currStart;
    const prevWeight = 1 - (elapsedInCurrent / this.windowMs);
    const estimated = Math.floor(entry.prevCount * prevWeight) + entry.currCount;

    if (estimated >= this.limit) {
      return { allowed: false, remaining: 0 };
    }

    entry.currCount++;
    return { allowed: true, remaining: this.limit - estimated - 1 };
  }
}

// ─────────────────────────────────────────────
// 4. TOKEN BUCKET — allows controlled bursts
// ─────────────────────────────────────────────
class TokenBucketLimiter {
  constructor(capacity, refillRate) {
    this.capacity = capacity;     // max tokens (burst size)
    this.refillRate = refillRate; // tokens added per second
    this.buckets = new Map();     // key → { tokens, lastRefill }
  }

  isAllowed(key, tokensNeeded = 1) {
    const now = Date.now();

    if (!this.buckets.has(key)) {
      this.buckets.set(key, { tokens: this.capacity, lastRefill: now });
    }

    const bucket = this.buckets.get(key);

    // Refill tokens based on elapsed time
    const elapsed = (now - bucket.lastRefill) / 1000; // seconds
    bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsed * this.refillRate);
    bucket.lastRefill = now;

    if (bucket.tokens >= tokensNeeded) {
      bucket.tokens -= tokensNeeded;
      return { allowed: true, remaining: Math.floor(bucket.tokens) };
    }

    return { allowed: false, remaining: 0, retryAfterMs: ((tokensNeeded - bucket.tokens) / this.refillRate) * 1000 };
  }
}

// ─────────────────────────────────────────────
// 5. EXPRESS MIDDLEWARE DEMO
// ─────────────────────────────────────────────
function createRateLimitMiddleware(limiter, keyFn = (req) => req.ip || req.socket?.remoteAddress) {
  return (req, res, next) => {
    const key = keyFn(req);
    const result = limiter.isAllowed(key);

    // Standard rate limit headers
    res.setHeader('X-RateLimit-Limit', limiter.limit || limiter.capacity);
    res.setHeader('X-RateLimit-Remaining', result.remaining);
    if (result.resetAt) res.setHeader('X-RateLimit-Reset', Math.ceil(result.resetAt / 1000));

    if (!result.allowed) {
      res.setHeader('Retry-After', Math.ceil((result.retryAfterMs || 0) / 1000));
      return res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests' }
      });
    }

    next();
  };
}

// Different limits per route:
// app.use('/api/auth', createRateLimitMiddleware(new TokenBucketLimiter(5, 0.1)));  // 5 burst, 1 per 10s
// app.use('/api/',    createRateLimitMiddleware(new SlidingWindowCounterLimiter(100, 60_000))); // 100/min

// ─────────────────────────────────────────────
// 6. DEMO / TEST
// ─────────────────────────────────────────────
function runDemo() {
  console.log('=== FIXED WINDOW (3 req / 1s) ===');
  const fw = new FixedWindowLimiter(3, 1000);
  for (let i = 1; i <= 5; i++) {
    const r = fw.isAllowed('user1');
    console.log(`  request ${i}: ${r.allowed ? '✓ allowed' : '✗ blocked'} | remaining: ${r.remaining}`);
  }

  console.log('\n=== SLIDING WINDOW LOG (3 req / 1s) ===');
  const sw = new SlidingWindowLogLimiter(3, 1000);
  for (let i = 1; i <= 5; i++) {
    const r = sw.isAllowed('user1');
    console.log(`  request ${i}: ${r.allowed ? '✓ allowed' : '✗ blocked'} | remaining: ${r.remaining}`);
  }

  console.log('\n=== TOKEN BUCKET (capacity=3, refill=1/s) ===');
  const tb = new TokenBucketLimiter(3, 1);
  for (let i = 1; i <= 5; i++) {
    const r = tb.isAllowed('user1');
    console.log(`  request ${i}: ${r.allowed ? '✓ allowed' : '✗ blocked'} | remaining: ${r.remaining}`);
  }
}

runDemo();

/**
 * COMPARISON:
 *
 * Algorithm         | Memory    | Burst Handling | Accuracy | Complexity
 * ─────────────────────────────────────────────────────────────────────
 * Fixed Window      | O(1)      | poor           | low      | trivial
 * Sliding Window Log| O(limit)  | good           | perfect  | medium
 * Sliding Counter   | O(1)      | good           | ~98%     | medium
 * Token Bucket      | O(1)      | by design      | good     | medium
 * Leaky Bucket      | O(queue)  | absorbed       | perfect  | higher
 *
 * IN PRODUCTION:
 * - Store state in Redis (so all server instances share limits)
 * - Use Redis Lua scripts for atomic increment+check
 * - Common libraries: express-rate-limit, rate-limiter-flexible
 */
