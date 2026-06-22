/**
 * TOPIC: JWT Authentication — Access + Refresh Token Flow
 *
 * Flow:
 *  1. User logs in → server returns accessToken (short-lived) + refreshToken (long-lived)
 *  2. Client sends accessToken in Authorization header for every request
 *  3. When accessToken expires → client sends refreshToken to /auth/refresh
 *  4. Server validates refreshToken, issues new accessToken (+ optionally new refreshToken)
 *  5. On logout → invalidate refreshToken (store revoked list or use stateful tokens)
 *
 * JWT structure: header.payload.signature (base64url encoded)
 * Verified with SECRET (HMAC) or PUBLIC KEY (RSA/ECDSA)
 *
 * Run: node 01-jwt-auth.js
 */

const crypto = require('crypto');

// ─────────────────────────────────────────────
// 1. JWT IMPLEMENTATION FROM SCRATCH
// ─────────────────────────────────────────────
// (In production use: jsonwebtoken, jose, or @fastify/jwt)

function base64urlEncode(str) {
  return Buffer.from(str).toString('base64')
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return Buffer.from(str, 'base64').toString();
}

const JWT = {
  sign(payload, secret, options = {}) {
    const header = base64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = base64urlEncode(JSON.stringify({
      ...payload,
      iat: Math.floor(Date.now() / 1000),
      exp: options.expiresInSec
        ? Math.floor(Date.now() / 1000) + options.expiresInSec
        : undefined,
    }));

    const signature = crypto
      .createHmac('sha256', secret)
      .update(`${header}.${body}`)
      .digest('base64url');

    return `${header}.${body}.${signature}`;
  },

  verify(token, secret) {
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('Invalid token format');

    const [header, body, signature] = parts;

    // Verify signature
    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${header}.${body}`)
      .digest('base64url');

    // Timing-safe comparison — prevents timing attacks
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig))) {
      throw new Error('Invalid signature');
    }

    const payload = JSON.parse(base64urlDecode(body));

    // Check expiration
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      throw new Error('Token expired');
    }

    return payload;
  },

  decode(token) {
    // Decode WITHOUT verifying (for reading claims before verification)
    const [, body] = token.split('.');
    return JSON.parse(base64urlDecode(body));
  }
};

// ─────────────────────────────────────────────
// 2. AUTH SERVICE — full flow
// ─────────────────────────────────────────────
const ACCESS_SECRET  = crypto.randomBytes(32).toString('hex');
const REFRESH_SECRET = crypto.randomBytes(32).toString('hex');

// In production: store in Redis with TTL
const revokedTokens = new Set();
const refreshTokenStore = new Map(); // refreshToken → userId

const AuthService = {
  // Generate token pair
  generateTokens(userId, roles = []) {
    const accessToken = JWT.sign(
      { sub: userId, roles, type: 'access' },
      ACCESS_SECRET,
      { expiresInSec: 15 * 60 } // 15 minutes
    );

    const refreshToken = JWT.sign(
      { sub: userId, type: 'refresh' },
      REFRESH_SECRET,
      { expiresInSec: 7 * 24 * 60 * 60 } // 7 days
    );

    // Store refresh token (for invalidation on logout)
    refreshTokenStore.set(refreshToken, userId);

    return { accessToken, refreshToken };
  },

  // Verify access token
  verifyAccessToken(token) {
    if (revokedTokens.has(token)) throw new Error('Token revoked');
    const payload = JWT.verify(token, ACCESS_SECRET);
    if (payload.type !== 'access') throw new Error('Wrong token type');
    return payload;
  },

  // Refresh — exchange refresh token for new access token
  refresh(refreshToken) {
    if (!refreshTokenStore.has(refreshToken)) throw new Error('Unknown refresh token');
    if (revokedTokens.has(refreshToken)) throw new Error('Refresh token revoked');

    const payload = JWT.verify(refreshToken, REFRESH_SECRET);
    if (payload.type !== 'refresh') throw new Error('Wrong token type');

    // Rotation: invalidate old refresh token, issue new one (prevents token reuse)
    refreshTokenStore.delete(refreshToken);
    revokedTokens.add(refreshToken);

    return this.generateTokens(payload.sub);
  },

  // Logout — revoke all tokens
  logout(accessToken, refreshToken) {
    revokedTokens.add(accessToken);
    if (refreshToken) {
      revokedTokens.add(refreshToken);
      refreshTokenStore.delete(refreshToken);
    }
  }
};

// ─────────────────────────────────────────────
// 3. MIDDLEWARE
// ─────────────────────────────────────────────
function authMiddleware(req, res, next) {
  // Extract token from Authorization: Bearer <token>
  const authHeader = req.headers?.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res?.status(401).json({ error: { code: 'NO_TOKEN', message: 'Authorization required' } });
  }

  const token = authHeader.slice(7);
  try {
    req.user = AuthService.verifyAccessToken(token);
    next();
  } catch (err) {
    const isExpired = err.message === 'Token expired';
    return res?.status(401).json({
      error: {
        code: isExpired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
        message: err.message,
      }
    });
  }
}

// Role-based access control middleware
function requireRole(...roles) {
  return (req, res, next) => {
    const userRoles = req.user?.roles || [];
    if (!roles.some(role => userRoles.includes(role))) {
      return res?.status(403).json({ error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } });
    }
    next();
  };
}

// ─────────────────────────────────────────────
// 4. DEMO
// ─────────────────────────────────────────────
console.log('--- JWT AUTH DEMO ---');

// Login
const { accessToken, refreshToken } = AuthService.generateTokens('user-123', ['user', 'admin']);
console.log('\n[login] tokens generated');
console.log('accessToken (first 50 chars):', accessToken.slice(0, 50) + '...');

// Verify
try {
  const payload = AuthService.verifyAccessToken(accessToken);
  console.log('\n[verify] success:', payload);
} catch (err) {
  console.error('[verify] failed:', err.message);
}

// Decode without verification (read claims)
const claims = JWT.decode(accessToken);
console.log('\n[decode] userId:', claims.sub, '| roles:', claims.roles);

// Refresh
const { accessToken: newAccess } = AuthService.refresh(refreshToken);
console.log('\n[refresh] new access token generated');

// Logout
AuthService.logout(accessToken, refreshToken);
try {
  AuthService.verifyAccessToken(accessToken);
} catch (err) {
  console.log('\n[logout] old token correctly rejected:', err.message);
}

// Simulate middleware
const fakeReq = { headers: { authorization: `Bearer ${newAccess}` } };
fakeReq.user = null;
authMiddleware(fakeReq, null, () => console.log('\n[middleware] auth passed, user:', fakeReq.user?.sub));

/**
 * SECURITY NOTES:
 *  - Store refresh tokens in httpOnly cookie (not localStorage — XSS safe)
 *  - Short accessToken TTL (15min) limits exposure if stolen
 *  - Implement refresh token rotation (invalidate old on use)
 *  - Use RS256 (asymmetric) if multiple services verify tokens — they only need public key
 *  - Blacklist revoked tokens in Redis with TTL = token's remaining lifetime
 *  - Never put sensitive data in JWT payload — it's base64 encoded, NOT encrypted
 */
