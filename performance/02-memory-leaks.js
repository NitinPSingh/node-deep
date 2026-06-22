/**
 * TOPIC: Memory Leaks — Detection & Prevention
 *
 * A memory leak = memory that is no longer needed but not garbage collected.
 * GC can't collect objects that still have live references.
 *
 * Run: node --expose-gc 02-memory-leaks.js
 */

// ─────────────────────────────────────────────
// LEAK PATTERN 1: Accumulating global/module-level objects
// ─────────────────────────────────────────────
console.log('--- LEAK 1: Global Cache without eviction ---');

// ❌ LEAK — grows forever
const globalCache = {};
function cacheUser_BAD(id, data) {
  globalCache[id] = data; // never cleaned up
}

// ✅ FIX — use Map with size limit (LRU) or TTL
const MAX_CACHE = 100;
const safeCache = new Map();
function cacheUser_GOOD(id, data) {
  if (safeCache.size >= MAX_CACHE) {
    const firstKey = safeCache.keys().next().value;
    safeCache.delete(firstKey); // evict oldest
  }
  safeCache.set(id, data);
}

// EVEN BETTER: use WeakMap so GC handles cleanup
// const weakCache = new WeakMap(); // key must be object

// ─────────────────────────────────────────────
// LEAK PATTERN 2: Forgotten event listeners
// ─────────────────────────────────────────────
console.log('\n--- LEAK 2: Forgotten Event Listeners ---');
const { EventEmitter } = require('events');

// ❌ LEAK — every call adds a new listener that's never removed
const emitter = new EventEmitter();
function setupService_BAD() {
  emitter.on('data', (d) => console.log(d)); // adds listener each call
  // if called 1000 times → 1000 listeners, all keeping closures alive
}

// ✅ FIX — use once(), remove listener, or use AbortController pattern
function setupService_GOOD() {
  const handler = (d) => console.log('[handler]', d);
  emitter.on('data', handler);
  return () => emitter.off('data', handler); // return cleanup function
}
const cleanup = setupService_GOOD();
// ... later when service is no longer needed:
cleanup(); // removes listener

// Check for leaks:
console.log('listener count:', emitter.listenerCount('data'));
// Node.js warns if > 10 listeners on same event (configurable)

// ─────────────────────────────────────────────
// LEAK PATTERN 3: Closure over large objects
// ─────────────────────────────────────────────
console.log('\n--- LEAK 3: Closure Holding Large Data ---');

// ❌ LEAK — bigData is captured in closure even if unused
function createHandler_BAD() {
  const bigData = new Array(100_000).fill('x'); // 100k strings
  return function handleRequest(req) {
    // bigData is captured here even though it's never used!
    return req.url;
  };
}

// ✅ FIX — don't capture what you don't need
function createHandler_GOOD() {
  const bigData = new Array(100_000).fill('x');
  const needed = bigData.length; // extract only what's needed
  bigData.length = 0; // help GC (though not always necessary)
  return function handleRequest(req) {
    return `${req.url} (bigData had ${needed} items)`;
  };
}

// ─────────────────────────────────────────────
// LEAK PATTERN 4: setInterval / setTimeout not cleared
// ─────────────────────────────────────────────
console.log('\n--- LEAK 4: Uncleaned Timers ---');

// ❌ LEAK — interval keeps the callback (and its closure) alive
function startPolling_BAD() {
  return setInterval(() => {
    // This closure and anything it references won't be GC'd
    console.log('polling...');
  }, 1000);
}

// ✅ FIX — always store the ID and clear when done
class PollingService {
  constructor() {
    this._intervalId = null;
  }

  start() {
    this._intervalId = setInterval(() => this._poll(), 1000);
  }

  stop() {
    clearInterval(this._intervalId);
    this._intervalId = null;
  }

  _poll() { /* do work */ }
}

// ─────────────────────────────────────────────
// LEAK PATTERN 5: Streams not consumed / destroyed
// ─────────────────────────────────────────────
console.log('\n--- LEAK 5: Unconsumed Streams ---');
const { Readable } = require('stream');

// ❌ LEAK — creating a readable but never consuming it
// const stream = fs.createReadStream('/large-file');
// stream.on('data', () => {}); // if you forget this, data buffers in memory

// ✅ FIX — always consume or destroy
function safeStream(stream) {
  return new Promise((resolve, reject) => {
    stream.on('error', reject);
    stream.resume(); // consume and discard if you don't need data
    stream.on('end', resolve);
  });
}

// ─────────────────────────────────────────────
// LEAK PATTERN 6: Promises that never settle
// ─────────────────────────────────────────────
console.log('\n--- LEAK 6: Dangling Promises ---');

// ❌ LEAK — promise (and its closure) lives forever
// function waitForever() {
//   return new Promise(resolve => {
//     someEmitter.once('done', resolve); // if 'done' never fires...
//   });
// }

// ✅ FIX — always add a timeout
function withTimeout(promise, ms) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('Timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

// ─────────────────────────────────────────────
// DETECTION: Memory growth tracking
// ─────────────────────────────────────────────
console.log('\n--- MEMORY GROWTH DETECTION ---');

class MemoryMonitor {
  constructor(thresholdMB = 50, intervalMs = 5000) {
    this.threshold = thresholdMB * 1024 * 1024;
    this.baseline = process.memoryUsage().heapUsed;
    this._id = setInterval(() => this._check(), intervalMs);
  }

  _check() {
    const current = process.memoryUsage().heapUsed;
    const growth = current - this.baseline;
    const growthMB = (growth / 1024 / 1024).toFixed(1);
    console.log(`[MemMonitor] heap: ${(current/1024/1024).toFixed(1)}MB (+${growthMB}MB since start)`);
    if (growth > this.threshold) {
      console.error(`[MemMonitor] ⚠️  Possible memory leak! Growth: ${growthMB}MB`);
    }
  }

  stop() { clearInterval(this._id); }
}

const monitor = new MemoryMonitor(50, 1000);

// Simulate leak detection:
const leakArray = [];
const leakInterval = setInterval(() => {
  leakArray.push(new Array(1000).fill('leak')); // growing
}, 100);

setTimeout(() => {
  clearInterval(leakInterval);
  monitor.stop();

  if (global.gc) {
    global.gc();
    console.log('\nAfter GC:', (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1), 'MB');
  }

  // Note: leakArray still holds reference — GC won't collect
  leakArray.length = 0; // now GC can collect
  if (global.gc) {
    global.gc();
    console.log('After clearing leak:', (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1), 'MB');
  }
}, 3000);

/**
 * DETECTION TOOLS:
 *  node --inspect → Chrome DevTools → Memory → "Take Heap Snapshot"
 *  Compare two snapshots → "Objects allocated between snapshots"
 *
 *  clinic doctor -- node app.js   → detects memory growth
 *
 *  heapdump package:
 *    const heapdump = require('heapdump');
 *    process.on('SIGUSR2', () => heapdump.writeSnapshot());
 *    # kill -USR2 <pid>  → write snapshot to disk
 *    Load .heapsnapshot in Chrome DevTools
 *
 *  memwatch-next package:
 *    const memwatch = require('@airbnb/node-memwatch');
 *    memwatch.on('leak', info => console.error('Leak detected!', info));
 */
