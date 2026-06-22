/**
 * MACHINE CODING: Middleware Pipeline (Express-like)
 *
 * Build an Express-style middleware system from scratch:
 * - next() chaining
 * - Error handling middleware (4-arg: err, req, res, next)
 * - Route-specific middleware
 * - Router nesting
 * - Middleware short-circuiting
 *
 * Run: node 07-middleware-pipeline.js
 * Test: curl http://localhost:4007/api/users
 */

const http = require('http');
const url = require('url');

// ─────────────────────────────────────────────
// APPLICATION CLASS
// ─────────────────────────────────────────────
class Application {
  constructor() {
    this._middlewares = [];  // global middlewares (run for every request)
    this._routers = [];      // { method, path, handlers[] }
    this._errorHandlers = [];
  }

  /**
   * Add global middleware
   * @param {string|Function} pathOrFn - path prefix or handler fn
   * @param {Function} [fn] - handler if path given
   */
  use(pathOrFn, fn = null) {
    if (typeof pathOrFn === 'function') {
      // Global middleware (no path filter)
      this._middlewares.push({ path: null, handler: pathOrFn });
    } else {
      // Path-prefixed middleware
      this._middlewares.push({ path: pathOrFn, handler: fn });
    }
    return this;
  }

  // HTTP method shortcuts
  get(path, ...handlers)    { return this._addRoute('GET',    path, handlers); }
  post(path, ...handlers)   { return this._addRoute('POST',   path, handlers); }
  put(path, ...handlers)    { return this._addRoute('PUT',    path, handlers); }
  patch(path, ...handlers)  { return this._addRoute('PATCH',  path, handlers); }
  delete(path, ...handlers) { return this._addRoute('DELETE', path, handlers); }

  _addRoute(method, path, handlers) {
    this._routers.push({ method, path, handlers });
    return this;
  }

  /**
   * Create the http.createServer callback
   */
  callback() {
    return (req, res) => {
      // Augment req/res with Express-like helpers
      this._augmentReq(req);
      this._augmentRes(res);

      this._dispatch(req, res);
    };
  }

  listen(port, cb) {
    const server = http.createServer(this.callback());
    server.listen(port, cb);
    return server;
  }

  _dispatch(req, res) {
    const parsedUrl = url.parse(req.url, true);
    req.path = parsedUrl.pathname;
    req.query = parsedUrl.query;

    // Build the middleware chain for this request:
    // 1. Global middlewares (path-filtered)
    // 2. Route-specific middlewares
    // 3. Error handlers

    const chain = [];

    // Global middlewares
    for (const { path, handler } of this._middlewares) {
      if (path === null || req.path.startsWith(path)) {
        chain.push(handler);
      }
    }

    // Route middlewares
    for (const { method, path, handlers } of this._routers) {
      if (method === req.method) {
        const params = this._matchPath(path, req.path);
        if (params !== null) {
          req.params = params;
          chain.push(...handlers);
          break; // first matching route wins
        }
      }
    }

    // 404 handler if no route matched
    chain.push((req, res) => {
      res.status(404).json({ error: `${req.method} ${req.path} not found` });
    });

    // Run the chain
    this._runChain(chain, req, res, 0);
  }

  _runChain(chain, req, res, index) {
    if (index >= chain.length) return;

    const handler = chain[index];

    // next() function — advances to the next middleware
    const next = (err) => {
      if (err) {
        // Error passed to next() → skip to error handlers
        this._runErrorHandlers(err, req, res);
        return;
      }
      this._runChain(chain, req, res, index + 1);
    };

    try {
      // Distinguish error-handler middleware (4 args: err, req, res, next)
      if (handler.length === 4) {
        // Skip non-error middlewares during normal flow
        next();
      } else {
        handler(req, res, next);
      }
    } catch (err) {
      this._runErrorHandlers(err, req, res);
    }
  }

  _runErrorHandlers(err, req, res) {
    // Find all 4-arg middlewares registered as error handlers
    const errorHandlers = this._middlewares
      .filter(m => m.handler.length === 4)
      .map(m => m.handler);

    errorHandlers.push((err, req, res, next) => {
      // Default error handler
      res.status(500).json({ error: err.message || 'Internal Server Error' });
    });

    let i = 0;
    const nextError = () => {
      if (i >= errorHandlers.length) return;
      const handler = errorHandlers[i++];
      try {
        handler(err, req, res, nextError);
      } catch (e) {
        nextError();
      }
    };
    nextError();
  }

  /**
   * Match a route pattern with path params
   * /users/:id matches /users/123 → { id: '123' }
   */
  _matchPath(pattern, path) {
    const patternParts = pattern.split('/');
    const pathParts = path.split('/');
    if (patternParts.length !== pathParts.length) return null;

    const params = {};
    for (let i = 0; i < patternParts.length; i++) {
      if (patternParts[i].startsWith(':')) {
        params[patternParts[i].slice(1)] = pathParts[i]; // extract param
      } else if (patternParts[i] !== pathParts[i]) {
        return null; // mismatch
      }
    }
    return params;
  }

  _augmentReq(req) {
    req.params = {};
    req.body = null;
    req.user = null;

    // Parse body
    req.parseBody = () => new Promise((resolve, reject) => {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); }
      });
      req.on('error', reject);
    });
  }

  _augmentRes(res) {
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (data) => {
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(data));
      }
    };
    res.send = (data) => {
      if (!res.headersSent) res.end(String(data));
    };
  }
}

// ─────────────────────────────────────────────
// BUILT-IN MIDDLEWARES
// ─────────────────────────────────────────────

// Logger middleware
function logger(req, res, next) {
  const start = Date.now();
  console.log(`→ ${req.method} ${req.url}`);
  res.on('finish', () => {
    console.log(`← ${req.method} ${req.url} ${res.statusCode} (${Date.now() - start}ms)`);
  });
  next();
}

// JSON body parser middleware
function jsonParser(req, res, next) {
  const contentType = req.headers['content-type'] || '';
  if (contentType.includes('application/json')) {
    req.parseBody().then(body => {
      req.body = body;
      next();
    }).catch(next);
  } else {
    next();
  }
}

// Auth middleware
function requireAuth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  req.user = { id: 'user-1', token }; // simplified
  next();
}

// Error handler middleware (must have 4 params)
function errorHandler(err, req, res, next) {
  console.error(`[Error] ${err.message}`);
  res.status(err.status || 500).json({
    error: { code: err.code || 'INTERNAL_ERROR', message: err.message }
  });
}

// ─────────────────────────────────────────────
// DEMO APPLICATION
// ─────────────────────────────────────────────
const app = new Application();

// Global middlewares
app.use(logger);
app.use(jsonParser);
app.use(errorHandler); // 4-arg → automatically treated as error handler

// Routes
app.get('/api/users', requireAuth, (req, res) => {
  res.json({ users: [{ id: 1, name: 'Alice' }, { id: 2, name: 'Bob' }], user: req.user });
});

app.get('/api/users/:id', (req, res) => {
  res.json({ user: { id: req.params.id, name: 'Alice' } });
});

app.post('/api/users', requireAuth, async (req, res, next) => {
  try {
    req.body = await req.parseBody();
    if (!req.body.name) {
      const err = new Error('Name required');
      err.status = 400;
      return next(err); // pass to error handler
    }
    res.status(201).json({ created: { id: 3, ...req.body } });
  } catch (err) {
    next(err);
  }
});

app.get('/api/error', (req, res, next) => {
  const err = new Error('Something broke!');
  err.status = 500;
  next(err); // triggers error handler chain
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

app.listen(4007, () => {
  console.log('Middleware pipeline server on http://localhost:4007');
  console.log('\nTest:');
  console.log('  curl http://localhost:4007/health');
  console.log('  curl http://localhost:4007/api/users -H "Authorization: Bearer token123"');
  console.log('  curl http://localhost:4007/api/users/42');
  console.log('  curl http://localhost:4007/api/error');
  console.log("  curl -X POST http://localhost:4007/api/users -H 'Content-Type: application/json' -H 'Authorization: Bearer t' -d '{\"name\":\"Dave\"}'");
});

/**
 * KEY CONCEPTS DEMONSTRATED:
 *
 * 1. next() function advances the chain
 * 2. next(err) skips to error handlers
 * 3. Error handlers have 4 params: (err, req, res, next)
 * 4. Route params extracted via :paramName pattern
 * 5. Middleware can short-circuit by not calling next()
 * 6. Multiple handlers per route (middleware chaining)
 */
