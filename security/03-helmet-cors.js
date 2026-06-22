/**
 * TOPIC: Security Headers — Helmet & CORS
 *
 * Run: node 03-helmet-cors.js
 * Test: curl -I http://localhost:3003
 */

const http = require('http');

// ─────────────────────────────────────────────
// 1. SECURITY HEADERS (what Helmet sets)
// ─────────────────────────────────────────────
function setSecurityHeaders(res) {
  // Prevents clickjacking — blocks iframe embedding
  res.setHeader('X-Frame-Options', 'DENY');

  // Prevents MIME type sniffing (e.g., serving .txt as executable)
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Content Security Policy — restricts resources the page can load
  // Blocks inline scripts, only allows own-origin scripts
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",       // no inline JS, no CDN unless listed
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",       // no Flash, PDFs
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '));

  // HSTS — tell browsers to ALWAYS use HTTPS (never HTTP)
  // max-age=31536000 = 1 year, includeSubDomains + preload for maximum coverage
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');

  // Disable browser DNS prefetching (prevents leaking URLs to DNS)
  res.setHeader('X-DNS-Prefetch-Control', 'off');

  // Don't send Referer header when navigating to external sites
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Restrict browser features (camera, microphone, etc.)
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  // Remove server fingerprint
  res.removeHeader('X-Powered-By');
  // Or in Express: app.disable('x-powered-by')
}

// ─────────────────────────────────────────────
// 2. CORS — Cross-Origin Resource Sharing
// ─────────────────────────────────────────────
// CORS controls which origins can make requests to your API

const CORS_CONFIG = {
  allowedOrigins: [
    'http://localhost:3000',
    'https://myapp.com',
    'https://staging.myapp.com',
  ],
  allowedMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID'],
  exposedHeaders: ['X-RateLimit-Remaining', 'X-Total-Count'],
  maxAge: 86400,        // preflight cache duration (seconds)
  credentials: true,    // allow cookies (requires specific origin, not *)
};

function handleCORS(req, res) {
  const origin = req.headers.origin;

  // Check if origin is allowed
  const isAllowed = !origin || CORS_CONFIG.allowedOrigins.includes(origin);

  if (isAllowed && origin) {
    res.setHeader('Access-Control-Allow-Origin', origin); // reflect specific origin
    // Note: if credentials: true, you CANNOT use '*' — must be specific origin
  } else if (!isAllowed) {
    // Block non-allowed origins by not setting CORS headers
    return false; // signals: origin not allowed
  }

  res.setHeader('Vary', 'Origin'); // tell caches this varies by origin

  if (CORS_CONFIG.credentials) {
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }

  res.setHeader('Access-Control-Expose-Headers', CORS_CONFIG.exposedHeaders.join(', '));

  // PREFLIGHT REQUEST (browser sends OPTIONS before actual request)
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', CORS_CONFIG.allowedMethods.join(', '));
    res.setHeader('Access-Control-Allow-Headers', CORS_CONFIG.allowedHeaders.join(', '));
    res.setHeader('Access-Control-Max-Age', String(CORS_CONFIG.maxAge));
    res.writeHead(204); // No Content
    res.end();
    return true; // handled
  }

  return false; // not a preflight
}

// ─────────────────────────────────────────────
// 3. COMBINED SERVER
// ─────────────────────────────────────────────
const server = http.createServer((req, res) => {
  // Apply security headers to all responses
  setSecurityHeaders(res);

  // Handle CORS (OPTIONS preflight returns here)
  if (handleCORS(req, res)) return;

  // API routes
  if (req.url === '/api/data' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'secure API response' }));
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(3003, () => {
  console.log('Secure server on http://localhost:3003');
  console.log('\nTest CORS:');
  console.log("  curl -H 'Origin: http://localhost:3000' http://localhost:3003/api/data");
  console.log("  curl -H 'Origin: http://evil.com' http://localhost:3003/api/data");
  console.log("\nCheck security headers:");
  console.log("  curl -I http://localhost:3003/api/data");
});

// ─────────────────────────────────────────────
// 4. CORS IN PRODUCTION (Express)
// ─────────────────────────────────────────────
/*
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const app = express();

// Helmet sets all security headers
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
    }
  },
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
}));

// CORS
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || CORS_CONFIG.allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`Origin ${origin} not allowed`));
    }
  },
  credentials: true,
  methods: CORS_CONFIG.allowedMethods,
  allowedHeaders: CORS_CONFIG.allowedHeaders,
  exposedHeaders: CORS_CONFIG.exposedHeaders,
}));
*/

/**
 * SECURITY HEADERS SUMMARY:
 *
 * Header                       | Protects Against
 * ────────────────────────────────────────────────────
 * X-Frame-Options: DENY        | Clickjacking
 * X-Content-Type-Options       | MIME sniffing attacks
 * Content-Security-Policy      | XSS, data injection
 * Strict-Transport-Security    | SSL stripping
 * Referrer-Policy              | Referrer info leakage
 * Permissions-Policy           | Feature abuse (camera etc)
 *
 * CORS PITFALLS:
 *  - credentials:true requires specific origin (not '*')
 *  - Browsers enforce CORS, servers just set headers
 *  - Server-to-server calls bypass CORS (Postman too)
 *  - CORS is NOT a security mechanism — use auth tokens!
 */
