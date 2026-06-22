/**
 * TOPIC: async/await — deep dive
 *
 * async/await is syntactic sugar over Promises.
 * An async function ALWAYS returns a Promise.
 */

// ─────────────────────────────────────────────
// 1. BASIC ASYNC/AWAIT
// ─────────────────────────────────────────────
async function fetchUser(id) {
  // await pauses THIS function but NOT the event loop
  const user = await delay(50, { id, name: 'Alice' });
  return user; // auto-wrapped in Promise.resolve()
}

// Calling an async function always gives a Promise
const p = fetchUser(1);
console.log('async fn returns:', p instanceof Promise); // true
p.then(u => console.log('user:', u));

// ─────────────────────────────────────────────
// 2. ERROR HANDLING PATTERNS
// ─────────────────────────────────────────────

// Pattern 1: try/catch (most readable)
async function pattern1() {
  try {
    const data = await willFail();
    return data;
  } catch (err) {
    console.log('[pattern1] caught:', err.message);
    return null; // return fallback
  }
}

// Pattern 2: .catch() on the awaited call
async function pattern2() {
  const data = await willFail().catch(err => {
    console.log('[pattern2] caught:', err.message);
    return null;
  });
  return data;
}

// Pattern 3: Go-style error handling (avoid double try/catch)
async function to(promise) {
  try {
    const data = await promise;
    return [null, data];
  } catch (err) {
    return [err, null];
  }
}

async function pattern3() {
  const [err, data] = await to(willFail());
  if (err) {
    console.log('[pattern3] error:', err.message);
    return;
  }
  return data;
}

// ─────────────────────────────────────────────
// 3. COMMON MISTAKES
// ─────────────────────────────────────────────

// ❌ MISTAKE 1: Forgetting await → promise never resolved
async function mistakeNoAwait() {
  const result = delay(50, 'value'); // returns Promise, not value!
  console.log('no await result:', result); // Promise { <pending> }
}

// ❌ MISTAKE 2: Sequential when parallel is possible
async function sequential() {
  const a = await delay(100, 'A'); // waits 100ms
  const b = await delay(100, 'B'); // waits another 100ms
  // Total: 200ms — UNNECESSARILY slow
  return [a, b];
}

// ✅ CORRECT: Run in parallel
async function parallel() {
  const [a, b] = await Promise.all([
    delay(100, 'A'),
    delay(100, 'B'),
  ]);
  // Total: ~100ms — both run simultaneously
  return [a, b];
}

// ❌ MISTAKE 3: await inside forEach — doesn't work!
async function mistakeForEach() {
  const items = [1, 2, 3];
  items.forEach(async item => {
    await delay(50, item); // forEach doesn't await these!
  });
  console.log('forEach: done before async ops complete'); // prints immediately
}

// ✅ CORRECT: Use for...of for sequential, Promise.all for parallel
async function correctLoop() {
  const items = [1, 2, 3];

  // Sequential (each waits for previous):
  for (const item of items) {
    const result = await delay(50, item);
    console.log('sequential loop:', result);
  }

  // Parallel (all at once):
  const results = await Promise.all(items.map(item => delay(50, item)));
  console.log('parallel loop:', results);
}

// ❌ MISTAKE 4: Not handling rejected promise from async IIFE
// (async () => { throw new Error('unhandled!') })(); // unhandledRejection!

// ✅ CORRECT:
(async () => {
  try {
    // your code
  } catch (err) {
    console.error('IIFE error:', err);
  }
})();

// ─────────────────────────────────────────────
// 4. ASYNC ITERATION (for await...of)
// ─────────────────────────────────────────────
// Works with async generators and Readable streams in Node.js 10+

async function* asyncGenerator() {
  for (let i = 1; i <= 3; i++) {
    await delay(30, null);
    yield i; // yields values asynchronously
  }
}

async function consumeAsyncGen() {
  console.log('\n--- async generator ---');
  for await (const val of asyncGenerator()) {
    console.log('received:', val); // 1, 2, 3 with 30ms gap
  }
}

// Readable streams are async iterable in Node.js!
const { Readable } = require('stream');
async function streamIteration() {
  const readable = Readable.from(['a', 'b', 'c']);
  console.log('\n--- stream as async iterable ---');
  for await (const chunk of readable) {
    console.log('chunk:', chunk);
  }
}

// ─────────────────────────────────────────────
// 5. ASYNC CLASS METHODS & PATTERNS
// ─────────────────────────────────────────────
class UserService {
  constructor(db) {
    this.db = db;
  }

  // Static factory for async initialization (constructors can't be async)
  static async create() {
    const db = await delay(10, { connected: true }); // simulate DB connect
    return new UserService(db);
  }

  async getUser(id) {
    return delay(20, { id, name: 'Alice' });
  }

  // Retry logic with async/await
  async getUserWithRetry(id, maxRetries = 3) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await this.getUser(id);
      } catch (err) {
        if (attempt === maxRetries) throw err;
        const backoff = attempt * 100; // exponential backoff
        console.log(`[retry] attempt ${attempt} failed, retrying in ${backoff}ms`);
        await delay(backoff, null);
      }
    }
  }
}

// ─────────────────────────────────────────────
// RUNNER
// ─────────────────────────────────────────────
function delay(ms, value) {
  return new Promise(resolve => setTimeout(() => resolve(value), ms));
}
function willFail() {
  return new Promise((_, reject) =>
    setTimeout(() => reject(new Error('network error')), 20)
  );
}

(async () => {
  await pattern1();
  await pattern2();
  await pattern3();
  await correctLoop();
  await consumeAsyncGen();
  await streamIteration();

  const svc = await UserService.create();
  const user = await svc.getUser(1);
  console.log('\nUserService.getUser:', user);
})();

/**
 * KEY TAKEAWAYS:
 * - async fn always returns a Promise, even if you return a plain value
 * - Use Promise.all() for parallel; for...of for sequential
 * - forEach doesn't work with async — use for...of or Promise.all(arr.map())
 * - for await...of works with async generators and Node.js Readable streams
 * - Constructors can't be async — use static factory pattern
 */
