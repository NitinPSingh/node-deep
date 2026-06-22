/**
 * TOPIC: OWASP Top 10 — Node.js Security Patterns
 *
 * Covers: SQL injection, NoSQL injection, XSS, CSRF,
 *         broken auth, insecure deserialization, XXE
 */

// ─────────────────────────────────────────────
// 1. SQL INJECTION
// ─────────────────────────────────────────────
console.log('--- SQL INJECTION ---');

// ❌ VULNERABLE — string interpolation
function getUser_VULNERABLE(username) {
  const query = `SELECT * FROM users WHERE name = '${username}'`;
  // If username = "admin' OR '1'='1" → returns ALL users
  // If username = "'; DROP TABLE users; --" → destroys data
  return query; // just showing the query
}

// ✅ SAFE — parameterized queries (pg, mysql2, better-sqlite3)
// db.query('SELECT * FROM users WHERE name = $1', [username])
// db.execute('SELECT * FROM users WHERE name = ?', [username])

function getUser_SAFE(username) {
  // Parameterized — username is treated as data, never as SQL
  const query = { text: 'SELECT * FROM users WHERE name = $1', values: [username] };
  return query;
}

const dangerous = getUser_VULNERABLE("admin' OR '1'='1");
const safe = getUser_SAFE("admin' OR '1'='1");
console.log('Vulnerable query:', dangerous);
console.log('Safe query:', safe);

// ─────────────────────────────────────────────
// 2. NOSQL INJECTION (MongoDB)
// ─────────────────────────────────────────────
console.log('\n--- NoSQL INJECTION ---');

// ❌ VULNERABLE — attacker passes object instead of string
// Request body: { "username": { "$gt": "" }, "password": { "$gt": "" } }
// This matches ALL documents (everyone is logged in)
function login_VULNERABLE(username, password) {
  return { username, password }; // if objects, MongoDB operators execute!
}

// ✅ SAFE — sanitize and validate types
function login_SAFE(username, password) {
  if (typeof username !== 'string' || typeof password !== 'string') {
    throw new Error('Invalid input types');
  }
  // Also: use express-mongo-sanitize to strip $ and . from req.body
  return { username: username.trim(), password };
}

// ─────────────────────────────────────────────
// 3. XSS (Cross-Site Scripting)
// ─────────────────────────────────────────────
console.log('\n--- XSS PREVENTION ---');

// ❌ VULNERABLE — inserting unsanitized user input into HTML
function renderPage_VULNERABLE(username) {
  return `<div>Welcome ${username}!</div>`;
  // If username = "<script>steal(document.cookie)</script>" → XSS!
}

// ✅ SAFE — escape HTML entities
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function renderPage_SAFE(username) {
  return `<div>Welcome ${escapeHtml(username)}!</div>`;
}

const malicious = '<script>alert("xss")</script>';
console.log('Vulnerable:', renderPage_VULNERABLE(malicious));
console.log('Safe:      ', renderPage_SAFE(malicious));

// Additional XSS defenses (via HTTP headers):
// Content-Security-Policy: default-src 'self' — blocks inline scripts
// X-XSS-Protection: 1; mode=block (legacy, CSP is better)

// ─────────────────────────────────────────────
// 4. CSRF (Cross-Site Request Forgery)
// ─────────────────────────────────────────────
console.log('\n--- CSRF PREVENTION ---');

const crypto = require('crypto');

// CSRF Token approach — synchronizer token pattern
const csrfTokens = new Map(); // sessionId → token

function generateCSRFToken(sessionId) {
  const token = crypto.randomBytes(32).toString('hex');
  csrfTokens.set(sessionId, token);
  return token; // embed in form: <input type="hidden" name="_csrf" value="token">
}

function validateCSRFToken(sessionId, submittedToken) {
  const expected = csrfTokens.get(sessionId);
  if (!expected || !submittedToken) return false;
  // Timing-safe comparison
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(submittedToken));
  } catch {
    return false; // different lengths
  }
}

// SameSite Cookie — modern, simpler CSRF protection
// Set-Cookie: session=xxx; SameSite=Strict; HttpOnly; Secure
// SameSite=Strict: cookie never sent on cross-site requests
// SameSite=Lax:    cookie sent on top-level navigation GET only

const token = generateCSRFToken('sess-123');
console.log('CSRF token valid:', validateCSRFToken('sess-123', token));
console.log('CSRF token invalid:', validateCSRFToken('sess-123', 'wrong'));

// ─────────────────────────────────────────────
// 5. INSECURE DESERIALIZATION
// ─────────────────────────────────────────────
// Never use eval(), Function(), serialize-javascript for user input

// ❌ VULNERABLE
// const obj = eval(`(${userInput})`); // can execute arbitrary code
// const obj = require('serialize-javascript').unserialize(userInput); // code execution

// ✅ SAFE
function safeDeserialize(input) {
  try {
    const obj = JSON.parse(input); // JSON.parse is safe — no code execution
    return obj;
  } catch {
    throw new Error('Invalid JSON input');
  }
}

// ─────────────────────────────────────────────
// 6. COMMAND INJECTION
// ─────────────────────────────────────────────
console.log('\n--- COMMAND INJECTION ---');

const { execFile } = require('child_process');

// ❌ VULNERABLE — never use exec() with user input
// exec(`ping ${userInput}`) — if userInput = "google.com; rm -rf /"

// ✅ SAFE — use execFile() with array args (no shell interpolation)
function pingHost_SAFE(hostname) {
  return new Promise((resolve, reject) => {
    // execFile passes args as array — no shell, no injection possible
    execFile('ping', ['-c', '1', hostname], { timeout: 5000 }, (err, stdout) => {
      if (err) reject(new Error('Ping failed'));
      else resolve(stdout);
    });
  });
}

// Also: VALIDATE hostname before passing
function isValidHostname(hostname) {
  return /^[a-zA-Z0-9][a-zA-Z0-9-_.]{0,253}$/.test(hostname);
}

// ─────────────────────────────────────────────
// 7. PROTOTYPE POLLUTION
// ─────────────────────────────────────────────
console.log('\n--- PROTOTYPE POLLUTION ---');

// ❌ VULNERABLE — merging user-supplied objects
function merge_VULNERABLE(target, source) {
  for (const key in source) {
    target[key] = source[key]; // __proto__ gets overwritten!
  }
}

// Attacker sends: { "__proto__": { "isAdmin": true } }
const victim = {};
merge_VULNERABLE(victim, JSON.parse('{"__proto__":{"isAdmin":true}}'));
console.log('pollution attack - any {}:', ({}).isAdmin); // true! - polluted Object.prototype

// ✅ FIX 1: Check for dangerous keys
function merge_SAFE(target, source) {
  for (const key of Object.keys(source)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    target[key] = source[key];
  }
}

// ✅ FIX 2: Use Object.create(null) for dictionaries (no prototype)
const safeDict = Object.create(null);
safeDict['key'] = 'value';
// safeDict.__proto__ is undefined — no prototype chain

// ✅ FIX 3: Use structuredClone() to deep clone safely
// ✅ FIX 4: Use lodash's _.merge() — it protects against prototype pollution

// Restore Object.prototype (cleanup demo pollution)
delete Object.prototype.isAdmin;

// ─────────────────────────────────────────────
// 8. SENSITIVE DATA EXPOSURE
// ─────────────────────────────────────────────

// ❌ Never log sensitive data
// console.log('User password:', password);
// console.log('JWT token:', token);
// console.log('DB connection:', connectionString); // contains credentials

// ✅ Sanitize objects before logging
function sanitizeForLog(obj) {
  const SENSITIVE = ['password', 'token', 'secret', 'apiKey', 'authorization', 'creditCard'];
  const clone = structuredClone(obj);
  for (const key of SENSITIVE) {
    if (key in clone) clone[key] = '[REDACTED]';
  }
  return clone;
}

const userObj = { id: 1, name: 'Alice', password: 'secret123', token: 'jwt...' };
console.log('\nSanitized for log:', sanitizeForLog(userObj));

// ─────────────────────────────────────────────
// 9. INPUT VALIDATION
// ─────────────────────────────────────────────
// Use libraries: joi, zod, yup, class-validator

// Simple manual validation example
function validateRegistration(body) {
  const errors = [];

  if (!body.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
    errors.push({ field: 'email', message: 'Valid email required' });
  }

  if (!body.password || body.password.length < 8) {
    errors.push({ field: 'password', message: 'Password must be at least 8 characters' });
  }

  if (body.age !== undefined) {
    const age = parseInt(body.age);
    if (isNaN(age) || age < 0 || age > 150) {
      errors.push({ field: 'age', message: 'Age must be 0-150' });
    }
  }

  return errors;
}

console.log('\nValidation errors:', validateRegistration({ email: 'bad', password: '123' }));
console.log('Validation errors:', validateRegistration({ email: 'a@b.com', password: 'password123' }));

/**
 * SECURITY CHECKLIST:
 *  ✅ Use parameterized queries (never string concat SQL)
 *  ✅ Validate and sanitize all user inputs (zod/joi)
 *  ✅ Escape HTML output (use template engines that auto-escape)
 *  ✅ Set security headers: CSP, HSTS, X-Frame-Options (use helmet)
 *  ✅ SameSite=Strict on cookies
 *  ✅ HTTPS everywhere (redirect HTTP → HTTPS)
 *  ✅ Rate limit auth endpoints (prevent brute force)
 *  ✅ Don't log sensitive data
 *  ✅ Keep dependencies updated (npm audit)
 *  ✅ Use execFile() not exec() for child processes
 */
