/**
 * MACHINE CODING: URL Shortener
 *
 * Features:
 * - Shorten a URL → short code
 * - Redirect short code → original URL
 * - Custom alias support
 * - TTL / expiry
 * - Click analytics
 * - Collision handling
 *
 * Run: node 05-url-shortener.js
 * Test:
 *   curl -X POST http://localhost:4005/shorten -H "Content-Type: application/json" -d '{"url":"https://google.com"}'
 *   curl -L http://localhost:4005/abc123
 */

const http = require('http');
const crypto = require('crypto');
const url = require('url');

// ─────────────────────────────────────────────
// STORAGE (in-memory; replace with Redis/DB in prod)
// ─────────────────────────────────────────────
const urlStore = new Map();     // shortCode → { originalUrl, createdAt, expiresAt, clicks }
const reverseMap = new Map();   // originalUrl → shortCode (for dedup)

// ─────────────────────────────────────────────
// SHORT CODE GENERATION
// ─────────────────────────────────────────────
const BASE62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const CODE_LENGTH = 6; // 62^6 = ~56 billion combinations

/**
 * Generate a Base62 short code from random bytes
 * More collision-resistant than Math.random()
 */
function generateCode(length = CODE_LENGTH) {
  const bytes = crypto.randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i++) {
    code += BASE62[bytes[i] % 62];
  }
  return code;
}

/**
 * Deterministic code from URL (for deduplication)
 * Same URL always gets same code (within same day — prevents abuse)
 */
function hashUrl(originalUrl) {
  const hash = crypto.createHash('sha256').update(originalUrl).digest();
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += BASE62[hash[i] % 62];
  }
  return code;
}

// ─────────────────────────────────────────────
// URL VALIDATION
// ─────────────────────────────────────────────
function isValidUrl(str) {
  try {
    const parsed = new URL(str);
    return ['http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

// ─────────────────────────────────────────────
// CORE SERVICE
// ─────────────────────────────────────────────
const UrlShortener = {
  /**
   * Shorten a URL
   * @param {string} originalUrl
   * @param {Object} options
   * @param {string} [options.alias] - custom alias
   * @param {number} [options.ttlSeconds] - expiry time
   * @returns {{ shortCode: string, shortUrl: string }}
   */
  shorten(originalUrl, { alias, ttlSeconds } = {}) {
    if (!isValidUrl(originalUrl)) throw new Error('Invalid URL');

    // Check for custom alias conflicts
    if (alias) {
      if (!/^[a-zA-Z0-9-_]{3,30}$/.test(alias)) throw new Error('Alias must be 3-30 alphanumeric chars');
      if (urlStore.has(alias)) throw new Error('Alias already taken');
    }

    // Deduplication — same URL gets same code (no alias)
    if (!alias && reverseMap.has(originalUrl)) {
      const existingCode = reverseMap.get(originalUrl);
      const existing = urlStore.get(existingCode);
      // Only reuse if not expired
      if (!existing.expiresAt || existing.expiresAt > Date.now()) {
        return { shortCode: existingCode, shortUrl: this._buildShortUrl(existingCode) };
      }
    }

    // Generate unique code with collision resolution
    let shortCode = alias || generateCode();
    let attempts = 0;
    while (!alias && urlStore.has(shortCode)) {
      shortCode = generateCode();
      if (++attempts > 10) throw new Error('Could not generate unique code');
    }

    const entry = {
      originalUrl,
      createdAt: Date.now(),
      expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null,
      clicks: 0,
      clickData: [], // [{ip, userAgent, timestamp}] — for analytics
    };

    urlStore.set(shortCode, entry);
    if (!alias) reverseMap.set(originalUrl, shortCode);

    return { shortCode, shortUrl: this._buildShortUrl(shortCode) };
  },

  /**
   * Resolve a short code to original URL, tracking click
   */
  resolve(shortCode, meta = {}) {
    const entry = urlStore.get(shortCode);
    if (!entry) return null;

    if (entry.expiresAt && entry.expiresAt < Date.now()) {
      urlStore.delete(shortCode);
      reverseMap.delete(entry.originalUrl);
      return null; // expired
    }

    entry.clicks++;
    entry.clickData.push({ ...meta, timestamp: Date.now() });

    return entry.originalUrl;
  },

  /**
   * Get analytics for a short code
   */
  analytics(shortCode) {
    const entry = urlStore.get(shortCode);
    if (!entry) return null;
    return {
      shortCode,
      originalUrl: entry.originalUrl,
      clicks: entry.clicks,
      createdAt: new Date(entry.createdAt).toISOString(),
      expiresAt: entry.expiresAt ? new Date(entry.expiresAt).toISOString() : null,
      recentClicks: entry.clickData.slice(-10), // last 10 clicks
    };
  },

  delete(shortCode) {
    const entry = urlStore.get(shortCode);
    if (!entry) return false;
    urlStore.delete(shortCode);
    reverseMap.delete(entry.originalUrl);
    return true;
  },

  _buildShortUrl(code) {
    return `http://localhost:4005/${code}`;
  }
};

// ─────────────────────────────────────────────
// HTTP SERVER
// ─────────────────────────────────────────────
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); } catch { reject(new Error('Invalid JSON')); }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname;

  res.setHeader('Content-Type', 'application/json');

  try {
    // POST /shorten — create short URL
    if (req.method === 'POST' && pathname === '/shorten') {
      const { url: originalUrl, alias, ttlSeconds } = await parseBody(req);
      const result = UrlShortener.shorten(originalUrl, { alias, ttlSeconds });
      res.writeHead(201);
      res.end(JSON.stringify({ ...result, expiresIn: ttlSeconds ? `${ttlSeconds}s` : 'never' }));
      return;
    }

    // GET /analytics/:code
    if (req.method === 'GET' && pathname.startsWith('/analytics/')) {
      const code = pathname.slice('/analytics/'.length);
      const data = UrlShortener.analytics(code);
      if (!data) { res.writeHead(404); res.end(JSON.stringify({ error: 'Not found' })); return; }
      res.writeHead(200);
      res.end(JSON.stringify(data));
      return;
    }

    // DELETE /:code
    if (req.method === 'DELETE' && pathname.length > 1) {
      const code = pathname.slice(1);
      const deleted = UrlShortener.delete(code);
      res.writeHead(deleted ? 200 : 404);
      res.end(JSON.stringify({ deleted }));
      return;
    }

    // GET /:code — redirect
    if (req.method === 'GET' && pathname.length > 1) {
      const code = pathname.slice(1);
      const originalUrl = UrlShortener.resolve(code, {
        ip: req.socket.remoteAddress,
        userAgent: req.headers['user-agent'],
      });

      if (!originalUrl) {
        res.writeHead(404);
        res.end(JSON.stringify({ error: 'URL not found or expired' }));
        return;
      }

      // 301 = permanent redirect (browsers cache it — bad for analytics)
      // 302 = temporary redirect (each click goes through server — good for analytics)
      res.writeHead(302, { Location: originalUrl, 'Content-Type': 'text/plain' });
      res.end(`Redirecting to ${originalUrl}`);
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ error: 'Not found' }));

  } catch (err) {
    res.writeHead(400);
    res.end(JSON.stringify({ error: err.message }));
  }
});

server.listen(4005, () => {
  console.log('URL Shortener on http://localhost:4005');
  console.log('\nTry:');
  console.log("  curl -X POST http://localhost:4005/shorten -H 'Content-Type: application/json' -d '{\"url\":\"https://google.com\"}'");
  console.log("  curl -X POST http://localhost:4005/shorten -H 'Content-Type: application/json' -d '{\"url\":\"https://github.com\",\"alias\":\"gh\",\"ttlSeconds\":60}'");
  console.log("  curl -L http://localhost:4005/gh");
  console.log("  curl http://localhost:4005/analytics/gh");
});

/**
 * DESIGN DISCUSSION:
 *
 * Q: At 100M URLs, how do you store them?
 * A: Database (Postgres/Cassandra) + Redis cache
 *    Short code as primary key
 *    Index on original URL for deduplication
 *
 * Q: How to generate codes at scale?
 * A: Counter-based (auto-increment ID → Base62) — no collisions but predictable
 *    Hash-based — collisions possible, need conflict detection
 *    Pre-generate pool of codes and assign on demand
 *
 * Q: How to scale redirects to millions/second?
 * A: Redis for hot URLs, CDN-level caching,
 *    multiple stateless redirect servers behind load balancer
 *
 * Q: Why 302 over 301 for redirects?
 * A: 301 is cached by browser — analytics don't capture repeat visits
 *    302 hits your server each time — full click tracking
 */
