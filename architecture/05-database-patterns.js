/**
 * TOPIC: Database Patterns in Node.js
 *
 * Covers: connection pooling, query optimization, transactions,
 *         repository pattern, N+1 problem, migrations strategy
 *
 * (No real DB needed — patterns are shown with simulated calls)
 */

// ─────────────────────────────────────────────
// 1. CONNECTION POOLING
// ─────────────────────────────────────────────
// A new DB connection = ~100ms + overhead. Don't create per-request.
// Pool maintains warm connections ready to use.

class ConnectionPool {
  constructor({ min = 2, max = 10, idleTimeoutMs = 30_000 } = {}) {
    this.min = min;
    this.max = max;
    this.idleTimeoutMs = idleTimeoutMs;
    this.pool = [];       // idle connections
    this.active = 0;      // connections in use
    this.queue = [];      // waiting requests
    this._createInitial();
  }

  _createInitial() {
    for (let i = 0; i < this.min; i++) {
      this.pool.push(this._newConnection());
    }
  }

  _newConnection() {
    return {
      id: Math.random().toString(36).slice(2, 6),
      createdAt: Date.now(),
      query: async (sql, params) => {
        // Simulate DB query
        await delay(20);
        return [{ result: `${sql} → ${JSON.stringify(params)}` }];
      },
    };
  }

  async acquire() {
    if (this.pool.length > 0) {
      const conn = this.pool.pop();
      this.active++;
      console.log(`[Pool] acquired conn ${conn.id} (active: ${this.active}, idle: ${this.pool.length})`);
      return conn;
    }

    if (this.active < this.max) {
      const conn = this._newConnection();
      this.active++;
      console.log(`[Pool] created new conn ${conn.id} (active: ${this.active})`);
      return conn;
    }

    // Pool exhausted — wait for a connection to be released
    console.log('[Pool] exhausted — waiting...');
    return new Promise((resolve) => this.queue.push(resolve));
  }

  release(conn) {
    this.active--;
    if (this.queue.length > 0) {
      const resolve = this.queue.shift();
      this.active++;
      resolve(conn); // give to next waiter
    } else {
      this.pool.push(conn);
      console.log(`[Pool] released conn ${conn.id} (active: ${this.active}, idle: ${this.pool.length})`);
    }
  }

  // Run with automatic acquire/release
  async withConnection(fn) {
    const conn = await this.acquire();
    try {
      return await fn(conn);
    } finally {
      this.release(conn); // ALWAYS release, even on error
    }
  }
}

const pool = new ConnectionPool({ min: 2, max: 4 });

// ─────────────────────────────────────────────
// 2. REPOSITORY PATTERN — abstract DB from business logic
// ─────────────────────────────────────────────
class UserRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async findById(id) {
    return this.pool.withConnection(async (conn) => {
      const rows = await conn.query('SELECT * FROM users WHERE id = ?', [id]);
      return rows[0] || null;
    });
  }

  async findAll({ limit = 20, offset = 0 } = {}) {
    return this.pool.withConnection(conn =>
      conn.query('SELECT * FROM users LIMIT ? OFFSET ?', [limit, offset])
    );
  }

  async create(data) {
    return this.pool.withConnection(conn =>
      conn.query('INSERT INTO users (name, email) VALUES (?, ?)', [data.name, data.email])
    );
  }

  async update(id, data) {
    return this.pool.withConnection(conn =>
      conn.query('UPDATE users SET name = ? WHERE id = ?', [data.name, id])
    );
  }
}

// ─────────────────────────────────────────────
// 3. TRANSACTIONS
// ─────────────────────────────────────────────
async function transferFunds(fromUserId, toUserId, amount, pool) {
  return pool.withConnection(async (conn) => {
    try {
      await conn.query('BEGIN', []);

      const [from] = await conn.query('SELECT balance FROM accounts WHERE id = ? FOR UPDATE', [fromUserId]);
      const [to]   = await conn.query('SELECT balance FROM accounts WHERE id = ? FOR UPDATE', [toUserId]);

      if (!from || from.balance < amount) {
        throw new Error('Insufficient funds');
      }

      await conn.query('UPDATE accounts SET balance = balance - ? WHERE id = ?', [amount, fromUserId]);
      await conn.query('UPDATE accounts SET balance = balance + ? WHERE id = ?', [amount, toUserId]);
      await conn.query('INSERT INTO transactions VALUES (?, ?, ?, NOW())', [fromUserId, toUserId, amount]);

      await conn.query('COMMIT', []);
      console.log(`[TX] transferred $${amount} from ${fromUserId} to ${toUserId}`);
    } catch (err) {
      await conn.query('ROLLBACK', []);
      throw err;
    }
  });
}

// ─────────────────────────────────────────────
// 4. N+1 QUERY PROBLEM
// ─────────────────────────────────────────────
// N+1 = 1 query for list + N queries for each item's related data

// ❌ BAD — N+1 queries
async function getOrdersWithUsers_BAD(conn) {
  const orders = await conn.query('SELECT * FROM orders', []); // 1 query
  for (const order of orders) {
    order.user = await conn.query('SELECT * FROM users WHERE id = ?', [order.userId]); // N queries!
  }
  // Total: 1 + N queries
}

// ✅ GOOD — JOIN or batch query
async function getOrdersWithUsers_GOOD(conn) {
  // Option A: JOIN
  const orders = await conn.query(`
    SELECT o.*, u.name AS userName, u.email AS userEmail
    FROM orders o
    JOIN users u ON u.id = o.userId
  `, []); // 1 query

  // Option B: Batch (DataLoader pattern)
  const orderRows = await conn.query('SELECT * FROM orders', []);
  const userIds = [...new Set(orderRows.map(o => o.userId))]; // unique IDs
  const users = await conn.query('SELECT * FROM users WHERE id IN (?)', [userIds]); // 1 query
  const userMap = Object.fromEntries(users.map(u => [u.id, u]));
  return orderRows.map(o => ({ ...o, user: userMap[o.userId] }));
}

// ─────────────────────────────────────────────
// 5. DATALOADER PATTERN — batch + cache DB calls
// ─────────────────────────────────────────────
class DataLoader {
  constructor(batchFn, { maxBatchSize = 100 } = {}) {
    this.batchFn = batchFn;  // fn([keys]) → Promise<values[]>
    this.maxBatchSize = maxBatchSize;
    this.queue = [];
    this.cache = new Map();
    this._scheduled = false;
  }

  load(key) {
    if (this.cache.has(key)) return this.cache.get(key); // deduplicate

    const promise = new Promise((resolve, reject) => {
      this.queue.push({ key, resolve, reject });
      if (!this._scheduled) {
        this._scheduled = true;
        // Coalesce into batch at end of current tick
        process.nextTick(() => this._dispatch());
      }
    });

    this.cache.set(key, promise);
    return promise;
  }

  async _dispatch() {
    const batch = this.queue.splice(0, this.maxBatchSize);
    this._scheduled = this.queue.length > 0;
    if (this._scheduled) process.nextTick(() => this._dispatch());

    const keys = batch.map(b => b.key);
    try {
      const values = await this.batchFn(keys); // ONE DB call for all keys
      batch.forEach((item, i) => item.resolve(values[i]));
    } catch (err) {
      batch.forEach(item => item.reject(err));
    }
  }
}

// Usage:
const userLoader = new DataLoader(async (ids) => {
  console.log(`[DataLoader] batch loading ${ids.length} users: [${ids}]`);
  // Simulated: SELECT * FROM users WHERE id IN (ids)
  return ids.map(id => ({ id, name: `User ${id}` }));
});

// ─────────────────────────────────────────────
// 6. INDEXING STRATEGY (conceptual)
// ─────────────────────────────────────────────
const indexingGuide = `
INDEX RULES:
  ✅ Index columns used in WHERE, JOIN ON, ORDER BY, GROUP BY
  ✅ Composite index: (col1, col2) — order matters (leftmost prefix rule)
  ✅ Partial index: WHERE status = 'active' — only index subset of rows
  ❌ Over-indexing slows writes (each index updated on INSERT/UPDATE/DELETE)
  ❌ Low-cardinality columns (boolean, gender) rarely benefit from index

EXPLAIN ANALYZE output to watch:
  - Seq Scan → no index used (bad for large tables)
  - Index Scan → using index (good)
  - Index Only Scan → covering index (best — no heap access)
`;
console.log(indexingGuide);

// ─────────────────────────────────────────────
// DEMO
// ─────────────────────────────────────────────
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  console.log('=== CONNECTION POOL DEMO ===');
  const userRepo = new UserRepository(pool);

  // Run 6 parallel queries with only 4 pool slots
  await Promise.all([
    userRepo.findById(1),
    userRepo.findById(2),
    userRepo.findById(3),
    userRepo.findById(4),
    userRepo.findById(5), // will wait for pool slot
    userRepo.findById(6), // will wait for pool slot
  ]);

  console.log('\n=== DATALOADER DEMO ===');
  // These 5 .load() calls coalesce into ONE batch query:
  await Promise.all([1, 2, 3, 4, 5].map(id => userLoader.load(id)));
  await userLoader.load(1); // cache hit — no extra query
})();
