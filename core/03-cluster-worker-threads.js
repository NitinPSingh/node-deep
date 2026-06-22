/**
 * TOPIC: Cluster vs Worker Threads
 *
 * Node.js is single-threaded → can't use multiple CPU cores by default.
 * Two solutions:
 *
 * ┌─────────────────────┬──────────────────────────────────────┐
 * │ cluster             │ worker_threads                       │
 * ├─────────────────────┼──────────────────────────────────────┤
 * │ Multiple PROCESSES  │ Multiple THREADS in same process     │
 * │ Separate memory     │ Can share memory (SharedArrayBuffer) │
 * │ Great for HTTP      │ Great for CPU-intensive tasks        │
 * │ OS handles routing  │ Manual work distribution             │
 * └─────────────────────┴──────────────────────────────────────┘
 */

// ─────────────────────────────────────────────
// 1. CLUSTER — multi-process HTTP server
// ─────────────────────────────────────────────
const cluster = require('cluster');
const os = require('os');

if (cluster.isPrimary) {
  const numCPUs = os.cpus().length;
  console.log(`[Primary] PID: ${process.pid}, CPUs: ${numCPUs}`);

  // Fork one worker per CPU core
  for (let i = 0; i < Math.min(numCPUs, 2); i++) { // limit to 2 for demo
    const worker = cluster.fork();
    console.log(`[Primary] forked worker PID: ${worker.process.pid}`);
  }

  // Listen for worker messages
  cluster.on('message', (worker, message) => {
    console.log(`[Primary] message from worker ${worker.id}:`, message);
  });

  // Restart dead workers (resilience)
  cluster.on('exit', (worker, code, signal) => {
    console.log(`[Primary] worker ${worker.id} died (${signal || code}), restarting...`);
    cluster.fork();
  });

} else {
  // Each worker is a full Node.js process
  console.log(`[Worker ${cluster.worker.id}] PID: ${process.pid} started`);

  // In real usage: require('http').createServer(...).listen(3000)
  // OS load-balances incoming connections across workers (round-robin on Linux)

  process.send({ workerId: cluster.worker.id, pid: process.pid }); // IPC to primary

  // Simulate worker doing work then exiting
  setTimeout(() => process.exit(0), 500);
}

// ─────────────────────────────────────────────
// 2. WORKER THREADS — CPU-intensive task
// ─────────────────────────────────────────────
// NOTE: Run this section separately or comment out the cluster section above

/*
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

if (isMainThread) {
  console.log('[Main Thread] starting CPU-heavy computation in worker');

  // Spawn a worker, passing data via workerData
  const worker = new Worker(__filename, {
    workerData: { start: 1, end: 1_000_000 }
  });

  worker.on('message', result => {
    console.log(`[Main Thread] sum result: ${result}`);
  });

  worker.on('error', err => console.error('[Main Thread] worker error:', err));
  worker.on('exit', code => console.log(`[Main Thread] worker exited with code ${code}`));

  console.log('[Main Thread] NOT blocked — continues running while worker computes');

} else {
  // This code runs in the worker thread
  const { start, end } = workerData;
  let sum = 0;
  for (let i = start; i <= end; i++) sum += i;
  parentPort.postMessage(sum); // send result back to main thread
}
*/

// ─────────────────────────────────────────────
// 3. SHARED MEMORY with SharedArrayBuffer
// ─────────────────────────────────────────────
/*
const { Worker, isMainThread } = require('worker_threads');

if (isMainThread) {
  // SharedArrayBuffer allows threads to share the SAME memory region
  const sharedBuffer = new SharedArrayBuffer(4); // 4 bytes
  const sharedArray = new Int32Array(sharedBuffer);
  sharedArray[0] = 0;

  const worker = new Worker(`
    const { workerData } = require('worker_threads');
    const arr = new Int32Array(workerData.buffer);
    Atomics.add(arr, 0, 1); // thread-safe increment
    console.log('[Worker] incremented to:', arr[0]);
  `, { eval: true, workerData: { buffer: sharedBuffer } });

  worker.on('exit', () => {
    console.log('[Main] final value:', sharedArray[0]); // 1
  });
}
*/

/**
 * KEY TAKEAWAYS:
 * - cluster: use for web servers, scales across CPUs with separate memory
 * - worker_threads: use for CPU tasks (image processing, crypto, ML inference)
 * - worker_threads share memory via SharedArrayBuffer + Atomics (thread-safe ops)
 * - IPC (inter-process communication) in cluster uses process.send() / worker.on('message')
 * - Always restart dead cluster workers for high availability
 */
