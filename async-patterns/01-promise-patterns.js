/**
 * TOPIC: Promise Patterns
 *
 * Master these cold — interviewers love to ask the differences.
 */

// ─────────────────────────────────────────────
// 1. Promise.all — parallel, fails fast
// ─────────────────────────────────────────────
// All must resolve. If ANY rejects → immediately rejects.
// Results in same ORDER as input (not completion order).
async function demoAll() {
  const [a, b, c] = await Promise.all([
    fetch_fake(100, 'A'),
    fetch_fake(50,  'B'), // resolves first but still index 1
    fetch_fake(200, 'C'),
  ]);
  console.log('Promise.all:', a, b, c); // A B C (in order)
}

// ─────────────────────────────────────────────
// 2. Promise.allSettled — parallel, never fails
// ─────────────────────────────────────────────
// Waits for ALL, regardless of resolve/reject.
// Returns array of {status: 'fulfilled'|'rejected', value|reason}
async function demoAllSettled() {
  const results = await Promise.allSettled([
    fetch_fake(100, 'ok'),
    Promise.reject(new Error('boom')),
    fetch_fake(50, 'also ok'),
  ]);

  results.forEach((r, i) => {
    if (r.status === 'fulfilled') console.log(`[${i}] fulfilled:`, r.value);
    else console.log(`[${i}] rejected:`, r.reason.message);
  });
}

// ─────────────────────────────────────────────
// 3. Promise.race — first settles wins
// ─────────────────────────────────────────────
// Returns first to resolve OR reject — others keep running but results ignored
async function demoRace() {
  const result = await Promise.race([
    fetch_fake(300, 'slow'),
    fetch_fake(100, 'fast'), // wins
    fetch_fake(500, 'slower'),
  ]);
  console.log('Promise.race winner:', result); // fast
}

// PRACTICAL USE: timeout pattern
function withTimeout(promise, ms) {
  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms)
  );
  return Promise.race([promise, timeout]);
}

// ─────────────────────────────────────────────
// 4. Promise.any — first to RESOLVE (ignores rejections)
// ─────────────────────────────────────────────
// Like race but only cares about fulfilled.
// Throws AggregateError only if ALL reject.
async function demoAny() {
  try {
    const result = await Promise.any([
      Promise.reject(new Error('fail1')),
      fetch_fake(100, 'success'), // this resolves → wins
      Promise.reject(new Error('fail2')),
    ]);
    console.log('Promise.any:', result); // success
  } catch (e) {
    console.log('All rejected:', e.errors); // AggregateError
  }
}

// ─────────────────────────────────────────────
// 5. CHAINING — .then() chain vs async/await
// ─────────────────────────────────────────────
// Both are equivalent — async/await is syntactic sugar over promises

// Chain style:
function chainStyle() {
  return fetch_fake(50, 'data')
    .then(data => data.toUpperCase())
    .then(upper => `processed: ${upper}`)
    .catch(err => `error: ${err.message}`)
    .finally(() => console.log('chain: cleanup runs always'));
}

// async/await style:
async function awaitStyle() {
  try {
    const data = await fetch_fake(50, 'data');
    const upper = data.toUpperCase();
    return `processed: ${upper}`;
  } catch (err) {
    return `error: ${err.message}`;
  } finally {
    console.log('await: cleanup runs always');
  }
}

// ─────────────────────────────────────────────
// 6. CONCURRENCY CONTROL — limit parallel requests
// ─────────────────────────────────────────────
// Problem: Promise.all(1000 API calls) → hammers the server
// Solution: process in batches or use a semaphore

async function processInBatches(items, batchSize, asyncFn) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const batchResults = await Promise.all(batch.map(asyncFn)); // batchSize at a time
    results.push(...batchResults);
    console.log(`[batch] processed ${Math.min(i + batchSize, items.length)}/${items.length}`);
  }
  return results;
}

// Semaphore-based concurrency limiter
class Semaphore {
  constructor(limit) {
    this.limit = limit;
    this.running = 0;
    this.queue = [];
  }

  async acquire() {
    if (this.running < this.limit) {
      this.running++;
      return;
    }
    // Wait until a slot opens
    await new Promise(resolve => this.queue.push(resolve));
    this.running++;
  }

  release() {
    this.running--;
    if (this.queue.length > 0) {
      const next = this.queue.shift();
      next(); // wake up next waiter
    }
  }

  async run(fn) {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

async function limitedConcurrency(items, limit, asyncFn) {
  const sem = new Semaphore(limit);
  return Promise.all(items.map(item => sem.run(() => asyncFn(item))));
}

// ─────────────────────────────────────────────
// 7. UNHANDLED REJECTION — always handle!
// ─────────────────────────────────────────────
process.on('unhandledRejection', (reason, promise) => {
  console.error('[unhandledRejection] reason:', reason.message);
  // In production: log and exit
  // process.exit(1);
});

// ─────────────────────────────────────────────
// DEMO RUNNER
// ─────────────────────────────────────────────
function fetch_fake(ms, value) {
  return new Promise(resolve => setTimeout(() => resolve(value), ms));
}

(async () => {
  console.log('--- Promise.all ---');
  await demoAll();

  console.log('\n--- Promise.allSettled ---');
  await demoAllSettled();

  console.log('\n--- Promise.race ---');
  await demoRace();

  console.log('\n--- Promise.any ---');
  await demoAny();

  console.log('\n--- Batch processing 10 items, batch=3 ---');
  await processInBatches([1,2,3,4,5,6,7,8,9,10], 3, item =>
    fetch_fake(50, `item-${item}`)
  );

  console.log('\n--- Semaphore concurrency limit=2 ---');
  const results = await limitedConcurrency([1,2,3,4,5], 2, item =>
    fetch_fake(100, `done-${item}`)
  );
  console.log('results:', results);
})();

/**
 * QUICK REFERENCE:
 * Promise.all       → ALL resolve needed, fails fast on first reject
 * Promise.allSettled→ waits for ALL, never throws, gives {status, value/reason}
 * Promise.race      → first to settle (resolve OR reject) wins
 * Promise.any       → first to RESOLVE wins; AggregateError if all reject
 */
