/**
 * TOPIC: REST API Design Patterns
 *
 * Covers: versioning, idempotency, pagination, proper status codes,
 * error response format, HATEOAS hints
 *
 * Run: node 01-rest-api-design.js
 * Test: curl http://localhost:3001/api/v1/users
 */

const http = require('http');
const url = require('url');

// ─────────────────────────────────────────────
// 1. STANDARD ERROR RESPONSE FORMAT
// ─────────────────────────────────────────────
// Always return consistent error shapes
function errorResponse(res, statusCode, code, message, details = null) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    error: {
      code,       // machine-readable: "USER_NOT_FOUND", "VALIDATION_ERROR"
      message,    // human-readable
      details,    // optional field-level errors
    },
    timestamp: new Date().toISOString(),
  }));
}

function successResponse(res, statusCode, data, meta = null) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    data,
    meta,       // pagination info, counts, etc.
    timestamp: new Date().toISOString(),
  }));
}

// ─────────────────────────────────────────────
// 2. FAKE DATABASE
// ─────────────────────────────────────────────
const db = {
  users: new Map([
    [1, { id: 1, name: 'Alice', email: 'alice@example.com', role: 'admin' }],
    [2, { id: 2, name: 'Bob',   email: 'bob@example.com',   role: 'user'  }],
    [3, { id: 3, name: 'Carol', email: 'carol@example.com', role: 'user'  }],
  ]),
  nextId: 4,
};

// ─────────────────────────────────────────────
// 3. PAGINATION HELPER
// ─────────────────────────────────────────────
// CURSOR-BASED pagination (better for large datasets than OFFSET)
function paginate(items, { limit = 10, cursor = null }) {
  const allItems = [...items.values()];
  const cursorIndex = cursor
    ? allItems.findIndex(i => i.id === parseInt(cursor)) + 1
    : 0;

  const page = allItems.slice(cursorIndex, cursorIndex + limit);
  const nextCursor = page.length === limit ? page[page.length - 1].id : null;

  return {
    items: page,
    pagination: {
      limit,
      nextCursor,             // pass this as ?cursor= in next request
      hasMore: !!nextCursor,
    }
  };
}

// OFFSET-BASED (simpler but has issues with inserts/deletes during pagination):
function paginateOffset(items, { page = 1, limit = 10 }) {
  const allItems = [...items.values()];
  const offset = (page - 1) * limit;
  const data = allItems.slice(offset, offset + limit);
  return {
    items: data,
    pagination: {
      page, limit,
      total: allItems.length,
      totalPages: Math.ceil(allItems.length / limit),
    }
  };
}

// ─────────────────────────────────────────────
// 4. VALIDATION
// ─────────────────────────────────────────────
function validateUser(data) {
  const errors = [];
  if (!data.name || typeof data.name !== 'string') errors.push({ field: 'name', msg: 'required string' });
  if (!data.email || !data.email.includes('@')) errors.push({ field: 'email', msg: 'valid email required' });
  return errors;
}

// ─────────────────────────────────────────────
// 5. ROUTER
// ─────────────────────────────────────────────
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const parts = parsed.pathname.split('/').filter(Boolean);
  const query = parsed.query;
  const method = req.method;

  // e.g. ['api', 'v1', 'users', '1']
  const [, version, resource, id] = parts;

  // ── API VERSION CHECK ───────────────────────
  if (version !== 'v1') {
    return errorResponse(res, 400, 'INVALID_VERSION', 'Use /api/v1/...');
  }

  try {
    // ── GET /api/v1/users ────────────────────
    if (method === 'GET' && resource === 'users' && !id) {
      const { limit, cursor, page } = query;
      const result = cursor !== undefined
        ? paginate(db.users, { limit: +limit || 2, cursor })
        : paginateOffset(db.users, { page: +page || 1, limit: +limit || 2 });

      return successResponse(res, 200, result.items, result.pagination);
    }

    // ── GET /api/v1/users/:id ────────────────
    if (method === 'GET' && resource === 'users' && id) {
      const user = db.users.get(parseInt(id));
      if (!user) return errorResponse(res, 404, 'USER_NOT_FOUND', `No user with id ${id}`);
      return successResponse(res, 200, user);
    }

    // ── POST /api/v1/users ───────────────────
    if (method === 'POST' && resource === 'users') {
      const body = await parseBody(req);
      const errors = validateUser(body);
      if (errors.length) return errorResponse(res, 422, 'VALIDATION_ERROR', 'Invalid fields', errors);

      const newUser = { id: db.nextId++, ...body };
      db.users.set(newUser.id, newUser);

      res.setHeader('Location', `/api/v1/users/${newUser.id}`); // tell client where new resource is
      return successResponse(res, 201, newUser); // 201 Created
    }

    // ── PUT /api/v1/users/:id ────────────────
    // PUT = full replace (idempotent — same result if called N times)
    if (method === 'PUT' && resource === 'users' && id) {
      const body = await parseBody(req);
      const errors = validateUser(body);
      if (errors.length) return errorResponse(res, 422, 'VALIDATION_ERROR', 'Invalid fields', errors);

      const userId = parseInt(id);
      const updated = { id: userId, ...body };
      db.users.set(userId, updated);
      return successResponse(res, 200, updated);
    }

    // ── PATCH /api/v1/users/:id ──────────────
    // PATCH = partial update
    if (method === 'PATCH' && resource === 'users' && id) {
      const userId = parseInt(id);
      const existing = db.users.get(userId);
      if (!existing) return errorResponse(res, 404, 'USER_NOT_FOUND', `No user with id ${id}`);

      const body = await parseBody(req);
      const updated = { ...existing, ...body, id: userId }; // id can't be changed
      db.users.set(userId, updated);
      return successResponse(res, 200, updated);
    }

    // ── DELETE /api/v1/users/:id ─────────────
    // DELETE is idempotent — deleting non-existent returns 204 or 404 (pick one, be consistent)
    if (method === 'DELETE' && resource === 'users' && id) {
      db.users.delete(parseInt(id));
      res.writeHead(204); // 204 No Content
      res.end();
      return;
    }

    errorResponse(res, 404, 'NOT_FOUND', `${method} ${req.url} not found`);

  } catch (err) {
    console.error(err);
    errorResponse(res, 500, 'INTERNAL_ERROR', 'Something went wrong');
  }
});

server.listen(3001, () => {
  console.log('REST API running at http://localhost:3001');
  console.log('\nTry these:');
  console.log('  curl http://localhost:3001/api/v1/users');
  console.log('  curl http://localhost:3001/api/v1/users?limit=2&page=1');
  console.log('  curl http://localhost:3001/api/v1/users/1');
  console.log('  curl -X POST http://localhost:3001/api/v1/users -H "Content-Type: application/json" -d \'{"name":"Dave","email":"dave@x.com"}\'');
  console.log('  curl -X PATCH http://localhost:3001/api/v1/users/1 -H "Content-Type: application/json" -d \'{"name":"Alice2"}\'');
  console.log('  curl -X DELETE http://localhost:3001/api/v1/users/1');
});

/**
 * REST DESIGN CHEATSHEET:
 *
 * HTTP STATUS CODES:
 *  200 OK           — GET, PUT, PATCH success
 *  201 Created      — POST success (include Location header)
 *  204 No Content   — DELETE success
 *  400 Bad Request  — malformed request
 *  401 Unauthorized — not authenticated
 *  403 Forbidden    — authenticated but not authorized
 *  404 Not Found    — resource doesn't exist
 *  409 Conflict     — duplicate resource
 *  422 Unprocessable— validation errors
 *  429 Too Many Req — rate limited
 *  500 Server Error — unexpected error
 *
 * IDEMPOTENCY:
 *  GET, PUT, DELETE = idempotent (same result if repeated)
 *  POST, PATCH = NOT idempotent (each call can create/modify differently)
 *  For idempotent POST: use Idempotency-Key header
 *
 * VERSIONING strategies:
 *  1. URL path:    /api/v1/users    ← easiest to work with
 *  2. Header:      Accept: application/vnd.myapi.v1+json
 *  3. Query param: ?version=1
 */
