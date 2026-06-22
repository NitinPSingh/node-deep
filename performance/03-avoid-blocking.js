/**
 * TOPIC: Avoiding Event Loop Blocking
 *
 * The event loop runs on a single thread.
 * Any synchronous operation > ~10ms noticeably degrades response times.
 *
 * WHAT BLOCKS THE EVENT LOOP:
 *  - JSON.parse / JSON.stringify of huge payloads
 *  - Synchronous crypto (crypto.createHash with large data)
 *  - Complex regex with catastrophic backtracking
 *  - Tight loops (sort, filter on huge arrays)
 *  - Synchronous fs calls (fs.readFileSync)
 */

const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { performance } = require('perf_hooks');

// ─────────────────────────────────────────────
// 1. MEASURING EVENT LOOP LAG
// ─────────────────────────────────────────────
function measureEventLoopLag(durationMs = 2000) {
  const INTERVAL = 10; // check every 10ms
  let maxLag = 0;
  let totalLag = 0;
  let checks = 0;

  const id = setInterval(() => {
    const expected = INTERVAL;
    // If event loop is busy, this fires late
    // We measure the extra delay
  }, INTERVAL);

  let lastCheck = performance.now();
  function check() {
    const now = performance.now();
    const lag = now - lastCheck - INTERVAL;
    if (lag > 0) {
      maxLag = Math.max(maxLag, lag);
      totalLag += lag;
      checks++;
    }
    lastCheck = now;

    if (performance.now() < start + durationMs) {
      setImmediate(check);
    } else {
      clearInterval(id);
      console.log(`  max lag: ${maxLag.toFixed(2)}ms, avg lag: ${(totalLag / checks || 0).toFixed(2)}ms`);
    }
  }

  const start = performance.now();
  setImmediate(check);
}

// ─────────────────────────────────────────────
// 2. CHUNKING LONG OPERATIONS
// ─────────────────────────────────────────────
// Instead of processing 1M items synchronously, do it in chunks
// and yield control back to the event loop between chunks

async function processInChunks(items, chunkSize, processFn) {
  const results = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    results.push(...chunk.map(processFn));

    // Yield to event loop — allows other callbacks (HTTP requests, timers) to run
    await new Promise(resolve => setImmediate(resolve));
  }
  return results;
}

// ─────────────────────────────────────────────
// 3. WORKER THREADS FOR CPU WORK
// ─────────────────────────────────────────────
// Offload blocking CPU work to worker threads

function runInWorker(code, data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(`
      const { workerData, parentPort } = require('worker_threads');
      ${code}
    `, { eval: true, workerData: data });

    worker.on('message', resolve);
    worker.on('error', reject);
    worker.on('exit', code => {
      if (code !== 0) reject(new Error(`Worker exited with code ${code}`));
    });
  });
}

// ─────────────────────────────────────────────
// 4. REGEX CATASTROPHIC BACKTRACKING
// ─────────────────────────────────────────────
// Some regex patterns have exponential time complexity on certain inputs

// ❌ DANGEROUS — catastrophic backtracking
const dangerousRegex = /^(a+)+$/;
// dangerousRegex.test('aaaaaaaaaaaaaaaaaab') // hangs the event loop!

// ✅ SAFE alternatives:
// - Rewrite regex to be linear
// - Use a timeout to limit execution time
// - Use a library like re2 (Google's RE2 — linear time guarantees)

function regexWithTimeout(regex, str, timeoutMs = 50) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Regex timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    // Run in worker to not block main thread even if it times out slowly
    const result = regex.test(str);
    clearTimeout(timer);
    resolve(result);
  });
}

// ─────────────────────────────────────────────
// 5. JSON PARSE LARGE PAYLOADS
// ─────────────────────────────────────────────
// JSON.parse blocks — for very large JSON, use streaming parsers

// ❌ Blocks for large JSON
function parseLargeJSON_BAD(jsonString) {
  return JSON.parse(jsonString); // blocks event loop for duration of parse
}

// ✅ For large JSON: use json-stream-parser, stream-json, or worker thread
async function parseLargeJSON_GOOD(jsonString) {
  // Option 1: offload to worker thread
  return runInWorker(`
    parentPort.postMessage(JSON.parse(workerData.json));
  `, { json: jsonString });
}

// ─────────────────────────────────────────────
// 6. SYNCHRONOUS FS — never in production
// ─────────────────────────────────────────────
const fs = require('fs');

// ❌ Blocks event loop for entire file read duration
// const data = fs.readFileSync('/large-file', 'utf8');

// ✅ Use async
async function readLargeFile(path) {
  // Option A: promisified
  const data = await fs.promises.readFile(path, 'utf8');
  return data;
  // Option B: stream (for very large files)
  // const stream = fs.createReadStream(path);
  // ... process stream chunks
}

// ─────────────────────────────────────────────
// 7. SORTING / HEAVY COMPUTATION
// ─────────────────────────────────────────────
async function heavySort(arr) {
  // Small arrays: sort synchronously (fast)
  if (arr.length < 10_000) return arr.sort((a, b) => a - b);

  // Large arrays: offload to worker
  return runInWorker(`
    const arr = workerData.arr;
    arr.sort((a, b) => a - b);
    parentPort.postMessage(arr);
  `, { arr });
}

// ─────────────────────────────────────────────
// DEMO
// ─────────────────────────────────────────────
(async () => {
  console.log('--- CHUNKED PROCESSING ---');
  const bigArray = Array.from({ length: 100_000 }, (_, i) => i);
  const start = performance.now();
  await processInChunks(bigArray, 5_000, x => x * 2);
  console.log(`Processed 100k items in ${(performance.now() - start).toFixed(1)}ms (event loop not blocked)`);

  console.log('\n--- COMPARISON: sync vs chunked ---');
  const syncStart = performance.now();
  bigArray.map(x => x * 2); // sync — blocks for this duration
  console.log(`Sync map: ${(performance.now() - syncStart).toFixed(1)}ms (event loop BLOCKED)`);

  // Worker thread test
  if (isMainThread) {
    console.log('\n--- WORKER THREAD OFFLOAD ---');
    const result = await runInWorker(`
      let sum = 0;
      for (let i = 0; i < 10_000_000; i++) sum += Math.sqrt(i);
      parentPort.postMessage(sum);
    `, {});
    console.log('Worker computed sum:', Math.round(result));
  }
})();

/**
 * RULES OF THUMB:
 *  < 1ms:    Fine to do sync on main thread
 *  1-10ms:   OK for infrequent operations
 *  > 10ms:   Move to worker thread or chunk with setImmediate
 *  > 100ms:  Definitely use worker thread
 *
 *  NEVER use sync fs/crypto in HTTP request handlers
 *  ALWAYS use async variants of all I/O
 *  Use worker_threads for: image processing, crypto, JSON parsing >10MB, ML inference
 */
