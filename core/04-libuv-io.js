/**
 * TOPIC: libuv & Non-blocking I/O
 *
 * libuv is the C library underneath Node.js that handles:
 *  - Async I/O (file system, networking, DNS)
 *  - Thread pool (for blocking operations)
 *  - The event loop itself
 *
 * HOW IT WORKS:
 *  1. You call fs.readFile() in JS
 *  2. Node passes the task to libuv
 *  3. libuv uses its thread pool (default 4 threads) to do the blocking OS call
 *  4. When done, libuv pushes the callback into the event loop
 *  5. Event loop picks it up → your callback runs on the main thread
 *
 * Thread pool tasks: fs (except watch), crypto, dns.lookup, zlib
 * Kernel async (no thread pool): TCP/UDP sockets, pipes, child_process
 */

const fs = require('fs');
const crypto = require('crypto');
const { execSync } = require('child_process');

// ─────────────────────────────────────────────
// 1. Demonstrating non-blocking I/O
// ─────────────────────────────────────────────
console.log('[1] before readFile');

fs.readFile(__filename, 'utf8', (err, data) => {
  if (err) return console.error(err);
  // This runs asynchronously — after sync code and microtasks finish
  console.log(`[3] readFile done — ${data.length} bytes`);
});

console.log('[2] after readFile (sync code continues immediately)');
// Output order: [1] → [2] → [3]

// ─────────────────────────────────────────────
// 2. Thread pool — UV_THREADPOOL_SIZE
// ─────────────────────────────────────────────
// Default pool size = 4. If 4 crypto/fs tasks run simultaneously, the 5th waits.

function measureCrypto() {
  const start = Date.now();
  const tasks = [];

  for (let i = 0; i < 8; i++) {
    tasks.push(
      new Promise((resolve) => {
        // pbkdf2 uses the thread pool
        crypto.pbkdf2('password', 'salt', 1000, 64, 'sha512', (err, key) => {
          console.log(`  task ${i} done at +${Date.now() - start}ms`);
          resolve(key);
        });
      })
    );
  }

  console.log('\n--- 8 crypto tasks with 4 thread pool slots ---');
  console.log('Tasks 0-3 start immediately, 4-7 wait for a free thread');
  return Promise.all(tasks);
}

// Uncomment to see batching effect (tasks come in groups of 4):
// measureCrypto().then(() => console.log('all done'));

// ─────────────────────────────────────────────
// 3. Increase thread pool size (before any I/O)
// ─────────────────────────────────────────────
// Set UV_THREADPOOL_SIZE env var BEFORE starting node:
//   UV_THREADPOOL_SIZE=8 node 04-libuv-io.js
// Or in code (must be set before first I/O):
process.env.UV_THREADPOOL_SIZE = 8;

// ─────────────────────────────────────────────
// 4. BLOCKING THE EVENT LOOP — what NOT to do
// ─────────────────────────────────────────────
function blockingOperation() {
  // This BLOCKS the main thread — no other callbacks can run during this!
  const start = Date.now();
  while (Date.now() - start < 100) {} // spin for 100ms
  console.log('[blocking] done — event loop was frozen for 100ms');
}

// Non-blocking alternative using worker threads for CPU work (see 03-cluster-worker-threads.js)

// ─────────────────────────────────────────────
// 5. DNS lookup uses thread pool — dns.resolve does NOT
// ─────────────────────────────────────────────
const dns = require('dns');

// dns.lookup → uses getaddrinfo() → goes through thread pool (can block if pool full)
dns.lookup('google.com', (err, address) => {
  if (!err) console.log('\n[dns.lookup] address:', address, '← used thread pool');
});

// dns.resolve → uses kernel async networking → no thread pool
dns.resolve('google.com', (err, addresses) => {
  if (!err) console.log('[dns.resolve] address:', addresses[0], '← kernel async, no thread pool');
});

// ─────────────────────────────────────────────
// 6. Event loop tick timing
// ─────────────────────────────────────────────
const { performance } = require('perf_hooks');

// Measure how long each event loop tick takes
// In production use: clinic.js, 0x profiler, or --prof flag

let lastTime = performance.now();
setInterval(() => {
  const now = performance.now();
  const lag = now - lastTime - 10; // expected 10ms
  if (lag > 5) {
    console.log(`[event loop] lag detected: ${lag.toFixed(2)}ms extra`);
  }
  lastTime = now;
}, 10);

// Simulate lag (uncomment to see the detection trigger):
// setTimeout(() => blockingOperation(), 50);
setTimeout(() => process.exit(0), 200); // clean exit for demo

/**
 * KEY TAKEAWAYS:
 * - libuv thread pool (default 4) handles: fs, crypto, dns.lookup, zlib
 * - Networking (TCP/UDP) uses kernel async — no thread pool needed
 * - NEVER block the main thread with synchronous CPU work
 * - Increase UV_THREADPOOL_SIZE if you have many concurrent crypto/fs ops
 * - Use worker_threads for CPU-heavy work, not the main thread
 */
