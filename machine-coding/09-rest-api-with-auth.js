/**
 * MACHINE CODING: REST API with Full Auth (JWT + Refresh + RBAC)
 *
 * Features:
 * - Register, Login, Logout
 * - JWT access token + refresh token rotation
 * - Role-Based Access Control (RBAC)
 * - Password hashing (bcrypt-style using crypto)
 * - Protected routes
 * - Input validation
 *
 * Run: node 09-rest-api-with-auth.js
 * Test:
 *   # Register
 *   curl -X POST http://localhost:4009/auth/register -H 'Content-Type: application/json' -d '{"username":"alice","password":"secret123","role":"admin"}'
 *   # Login
 *   curl -X POST http://localhost:4009/auth/login -H 'Content-Type: application/json' -d '{"username":"alice","password":"secret123"}'
 *   # Use token
 *   curl http://localhost:4009/api/me -H 'Authorization: Bearer <token>'
 *   # Refresh
 *   curl -X POST http://localhost:4009/auth/refresh -H 'Content-Type: application/json' -d '{"refreshToken":"<token>"}'
 */

const http = require('http');
const crypto = require('crypto');
const url = require('url');

// ─────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────
const ACCESS_SECRET  = crypto.randomBytes(32).toString('hex');
const REFRESH_SECRET = crypto.randomBytes(32).toString('hex');
const ACCESS_TTL_SEC  = 60 * 15;      // 15 minutes
const REFRESH_TTL_SEC = 60 * 60 * 24 * 7; // 7 days

// ─────────────────────────────────────────────
// STORAGE (in-memory — replace with DB)
// ─────────────────────────────────────────────
const users = new Map();               // username → { id, username, passwordHash, role }
const refreshTokens = new Set();       // valid refresh tokens
const revokedTokens = new Set();       // revoked access tokens

// ─────────────────────────────────────────────
// PASSWORD HASHING (crypto — simulating bcrypt)
// In production: use bcrypt or argon2
// ─────────────────────────────────────────────
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`; // store salt + hash together
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const inputHash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(inputHash, 'hex'));
}

// ─────────────────────────────────────────────
// JWT (minimal — same as security/01-jwt-auth.js)
// ─────────────────────────────────────────────
const JWT = {
  sign(payload, secret, expiresInSec) {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({
      ...payload,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + expiresInSec,
    })).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
    return `${header}.${body}.${sig}`;
  },

  verify(token, secret) {
    const [header, body, sig] = token.split('.');
    if (!header || !body || !sig) throw new Error('Malformed token');
    const expected = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new Error('Invalid signature');
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (payload.exp < Math.floor(Date.now() / 1000)) throw new Error('Token expired');
    return payload;
  }
};

// ─────────────────────────────────────────────
// AUTH HELPERS
// ─────────────────────────────────────────────
function issueTokens(user) {
  const accessToken = JWT.sign(
    { sub: user.id, username: user.username, role: user.role, type: 'access' },
    ACCESS_SECRET, ACCESS_TTL_SEC
  );
  const refreshToken = JWT.sign(
    { sub: user.id, type: 'refresh' },
    REFRESH_SECRET, REFRESH_TTL_SEC
  );
  refreshTokens.add(refreshToken);
  return { accessToken, refreshToken, expiresIn: ACCESS_TTL_SEC };
}

// ─────────────────────────────────────────────
// MIDDLEWARE
// ─────────────────────────────────────────────
function authenticate(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) throw Object.assign(new Error('No token'), { status: 401 });
  const token = authHeader.slice(7);
  if (revokedTokens.has(token)) throw Object.assign(new Error('Token revoked'), { status: 401 });
  const payload = JWT.verify(token, ACCESS_SECRET);
  if (payload.type !== 'access') throw Object.assign(new Error('Wrong token type'), { status: 401 });
  req._token = token;
  return payload;
}

function requireRole(...roles) {
  return (user) => {
    if (!roles.includes(user.role)) {
      throw Object.assign(new Error(`Requires role: ${roles.join(' or ')}`), { status: 403 });
    }
  };
}

const requireAdmin = requireRole('admin');
const requireUser  = requireRole('user', 'admin');

// ─────────────────────────────────────────────
// VALIDATION
// ─────────────────────────────────────────────
function validateRegistration({ username, password, role }) {
  const errors = [];
  if (!username || username.length < 3) errors.push('username must be at least 3 chars');
  if (!password || password.length < 6) errors.push('password must be at least 6 chars');
  if (!['user', 'admin', 'moderator'].includes(role)) errors.push('role must be: user, admin, moderator');
  if (errors.length) throw Object.assign(new Error(errors.join('; ')), { status: 422 });
}

// ─────────────────────────────────────────────
// ROUTER
// ─────────────────────────────────────────────
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { reject(new Error('Invalid JSON')); } });
  });
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

async function router(req, res) {
  const parsed = url.parse(req.url, true);
  const path = parsed.pathname;
  const method = req.method;

  try {
    // ── POST /auth/register ──────────────────
    if (method === 'POST' && path === '/auth/register') {
      const body = await parseBody(req);
      validateRegistration(body);
      if (users.has(body.username)) throw Object.assign(new Error('Username taken'), { status: 409 });
      const user = {
        id: crypto.randomBytes(8).toString('hex'),
        username: body.username,
        passwordHash: hashPassword(body.password),
        role: body.role || 'user',
        createdAt: new Date().toISOString(),
      };
      users.set(user.username, user);
      const tokens = issueTokens(user);
      return json(res, 201, { message: 'Registered', userId: user.id, ...tokens });
    }

    // ── POST /auth/login ─────────────────────
    if (method === 'POST' && path === '/auth/login') {
      const { username, password } = await parseBody(req);
      const user = users.get(username);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        throw Object.assign(new Error('Invalid credentials'), { status: 401 });
      }
      const tokens = issueTokens(user);
      return json(res, 200, { message: 'Login successful', userId: user.id, ...tokens });
    }

    // ── POST /auth/refresh ───────────────────
    if (method === 'POST' && path === '/auth/refresh') {
      const { refreshToken } = await parseBody(req);
      if (!refreshToken || !refreshTokens.has(refreshToken)) {
        throw Object.assign(new Error('Invalid refresh token'), { status: 401 });
      }
      const payload = JWT.verify(refreshToken, REFRESH_SECRET);
      // Rotation: invalidate old, issue new
      refreshTokens.delete(refreshToken);
      revokedTokens.add(refreshToken);
      const user = [...users.values()].find(u => u.id === payload.sub);
      if (!user) throw Object.assign(new Error('User not found'), { status: 401 });
      const tokens = issueTokens(user);
      return json(res, 200, { message: 'Token refreshed', ...tokens });
    }

    // ── POST /auth/logout ────────────────────
    if (method === 'POST' && path === '/auth/logout') {
      const user = authenticate(req);
      revokedTokens.add(req._token);
      const { refreshToken } = await parseBody(req);
      if (refreshToken) { refreshTokens.delete(refreshToken); revokedTokens.add(refreshToken); }
      return json(res, 200, { message: 'Logged out' });
    }

    // ── GET /api/me ──────────────────────────
    if (method === 'GET' && path === '/api/me') {
      const user = authenticate(req);
      const userData = users.get(user.username);
      return json(res, 200, {
        id: userData.id, username: userData.username,
        role: userData.role, createdAt: userData.createdAt
      });
    }

    // ── GET /api/users (admin only) ──────────
    if (method === 'GET' && path === '/api/users') {
      const user = authenticate(req);
      requireAdmin(user);
      const allUsers = [...users.values()].map(({ id, username, role, createdAt }) =>
        ({ id, username, role, createdAt })
      );
      return json(res, 200, { users: allUsers, count: allUsers.length });
    }

    // ── DELETE /api/users/:id (admin only) ───
    if (method === 'DELETE' && path.startsWith('/api/users/')) {
      const user = authenticate(req);
      requireAdmin(user);
      const targetId = path.split('/').pop();
      const targetUser = [...users.values()].find(u => u.id === targetId);
      if (!targetUser) throw Object.assign(new Error('User not found'), { status: 404 });
      users.delete(targetUser.username);
      return json(res, 200, { message: `User ${targetId} deleted` });
    }

    json(res, 404, { error: `${method} ${path} not found` });

  } catch (err) {
    json(res, err.status || 500, { error: err.message });
  }
}

const server = http.createServer(router);
server.listen(4009, () => {
  console.log('Auth API server on http://localhost:4009\n');
  console.log('Quick test:');
  console.log("  # Register");
  console.log(`  curl -X POST http://localhost:4009/auth/register -H 'Content-Type: application/json' -d '{"username":"alice","password":"secret123","role":"admin"}'`);
  console.log("  # Login, grab accessToken, then:");
  console.log(`  curl http://localhost:4009/api/me -H 'Authorization: Bearer <accessToken>'`);
  console.log(`  curl http://localhost:4009/api/users -H 'Authorization: Bearer <accessToken>'`);
});
