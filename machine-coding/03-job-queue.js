/**
 * MACHINE CODING: Job Queue with Priority and Retry
 *
 * Features:
 * - Priority queue (higher priority runs first)
 * - Retry with exponential backoff
 * - Concurrency limit
 * - Job status tracking
 * - Dead Letter Queue (DLQ) for permanently failed jobs
 *
 * Run: node 03-job-queue.js
 */

const { EventEmitter } = require('events');

// ─────────────────────────────────────────────
// PRIORITY QUEUE — Min-Heap based
// Lower number = higher priority (priority 1 runs before priority 5)
// ─────────────────────────────────────────────
class MinHeap {
  constructor(compareFn = (a, b) => a.priority - b.priority) {
    this.heap = [];
    this.compare = compareFn;
  }

  push(item) {
    this.heap.push(item);
    this._bubbleUp(this.heap.length - 1);
  }

  pop() {
    if (this.heap.length === 0) return null;
    const top = this.heap[0];
    const last = this.heap.pop();
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this._sinkDown(0);
    }
    return top;
  }

  peek() { return this.heap[0] || null; }
  size() { return this.heap.length; }

  _bubbleUp(i) {
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (this.compare(this.heap[i], this.heap[parent]) < 0) {
        [this.heap[i], this.heap[parent]] = [this.heap[parent], this.heap[i]];
        i = parent;
      } else break;
    }
  }

  _sinkDown(i) {
    const n = this.heap.length;
    while (true) {
      let smallest = i;
      const left = 2 * i + 1;
      const right = 2 * i + 2;
      if (left < n && this.compare(this.heap[left], this.heap[smallest]) < 0) smallest = left;
      if (right < n && this.compare(this.heap[right], this.heap[smallest]) < 0) smallest = right;
      if (smallest !== i) {
        [this.heap[i], this.heap[smallest]] = [this.heap[smallest], this.heap[i]];
        i = smallest;
      } else break;
    }
  }
}

// ─────────────────────────────────────────────
// JOB
// ─────────────────────────────────────────────
class Job {
  constructor({ id, type, data, priority = 5, maxRetries = 3, delayMs = 0 }) {
    this.id = id || `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this.type = type;
    this.data = data;
    this.priority = priority;    // 1 = highest, 10 = lowest
    this.maxRetries = maxRetries;
    this.delayMs = delayMs;      // schedule for future execution
    this.attempts = 0;
    this.status = 'waiting';     // waiting | running | completed | failed | dead
    this.createdAt = Date.now();
    this.scheduledAt = Date.now() + delayMs;
    this.error = null;
    this.result = null;
  }
}

// ─────────────────────────────────────────────
// JOB QUEUE
// ─────────────────────────────────────────────
class JobQueue extends EventEmitter {
  constructor({ concurrency = 3 } = {}) {
    super();
    this.concurrency = concurrency;
    this.running = 0;
    this.queue = new MinHeap((a, b) => {
      // Primary: priority (lower = more urgent)
      if (a.priority !== b.priority) return a.priority - b.priority;
      // Secondary: earliest scheduled first (FIFO within same priority)
      return a.scheduledAt - b.scheduledAt;
    });
    this.processors = new Map();  // type → handler function
    this.jobs = new Map();        // id → job (for status tracking)
    this.dlq = [];                // dead letter queue
    this._schedulerInterval = null;
    this._startScheduler();
  }

  // Register a handler for a job type
  process(type, handler) {
    this.processors.set(type, handler);
    return this;
  }

  // Add a job to the queue
  add(jobConfig) {
    const job = new Job(jobConfig);
    this.jobs.set(job.id, job);
    this.queue.push(job);
    this.emit('job:added', job);
    console.log(`[Queue] added job ${job.id} (type: ${job.type}, priority: ${job.priority})`);
    setImmediate(() => this._process());
    return job.id;
  }

  // Get job status
  getJob(id) { return this.jobs.get(id); }

  // Queue stats
  stats() {
    const statusCount = {};
    for (const job of this.jobs.values()) {
      statusCount[job.status] = (statusCount[job.status] || 0) + 1;
    }
    return { queued: this.queue.size(), running: this.running, ...statusCount, dlq: this.dlq.length };
  }

  async _process() {
    // Don't exceed concurrency limit
    if (this.running >= this.concurrency) return;
    if (this.queue.size() === 0) return;

    // Check if next job is ready (delayed jobs might not be)
    const next = this.queue.peek();
    if (!next || next.scheduledAt > Date.now()) return;

    this.queue.pop();
    this.running++;
    next.status = 'running';
    next.startedAt = Date.now();
    this.emit('job:started', next);

    const handler = this.processors.get(next.type);
    if (!handler) {
      next.status = 'failed';
      next.error = `No processor for type: ${next.type}`;
      this.running--;
      this.emit('job:failed', next);
      return;
    }

    next.attempts++;
    try {
      next.result = await handler(next.data, next);
      next.status = 'completed';
      next.completedAt = Date.now();
      this.emit('job:completed', next);
      console.log(`[Queue] ✅ job ${next.id} completed in ${next.completedAt - next.startedAt}ms`);
    } catch (err) {
      next.error = err.message;
      console.error(`[Queue] ❌ job ${next.id} failed (attempt ${next.attempts}/${next.maxRetries + 1}): ${err.message}`);

      if (next.attempts <= next.maxRetries) {
        // Retry with exponential backoff
        const backoffMs = Math.min(1000 * Math.pow(2, next.attempts - 1), 30_000); // cap at 30s
        next.scheduledAt = Date.now() + backoffMs;
        next.status = 'waiting';
        console.log(`[Queue] 🔄 retrying job ${next.id} in ${backoffMs}ms`);
        this.queue.push(next);
        this.emit('job:retry', next);
      } else {
        // Max retries exceeded — move to DLQ
        next.status = 'dead';
        this.dlq.push(next);
        this.emit('job:dead', next);
        console.log(`[Queue] 💀 job ${next.id} moved to DLQ after ${next.attempts} attempts`);
      }
    } finally {
      this.running--;
      setImmediate(() => this._process()); // process next
    }
  }

  // Check for delayed jobs that are now ready
  _startScheduler() {
    this._schedulerInterval = setInterval(() => {
      const next = this.queue.peek();
      if (next && next.scheduledAt <= Date.now()) {
        this._process();
      }
    }, 100).unref();
  }

  stop() {
    clearInterval(this._schedulerInterval);
  }
}

// ─────────────────────────────────────────────
// DEMO
// ─────────────────────────────────────────────
const queue = new JobQueue({ concurrency: 2 });

// Register handlers
queue.process('email', async (data) => {
  await delay(200);
  console.log(`  📧 sent email to ${data.to}`);
  return { sent: true };
});

queue.process('resize-image', async (data, job) => {
  await delay(500);
  if (Math.random() < 0.3) throw new Error('Image server timeout'); // 30% failure
  console.log(`  🖼️  resized ${data.filename} to ${data.width}x${data.height}`);
  return { resized: true };
});

queue.process('report', async (data) => {
  await delay(300);
  console.log(`  📊 generated report for ${data.userId}`);
  return { reportUrl: `/reports/${data.userId}` };
});

// Event listeners
queue.on('job:dead', (job) => console.log(`  ⚠️  dead job: ${job.id} — ${job.error}`));

// Add jobs with different priorities
console.log('=== JOB QUEUE DEMO ===\n');

queue.add({ type: 'email',        data: { to: 'user@example.com' },   priority: 1 }); // urgent
queue.add({ type: 'resize-image', data: { filename: 'photo.jpg', width: 800, height: 600 }, priority: 5, maxRetries: 3 });
queue.add({ type: 'report',       data: { userId: 'u123' },            priority: 3 });
queue.add({ type: 'email',        data: { to: 'admin@example.com' },   priority: 2 });
queue.add({ type: 'resize-image', data: { filename: 'banner.png', width: 1200, height: 400 }, priority: 5 });

// Delayed job — runs after 1 second
queue.add({ type: 'report', data: { userId: 'u456' }, priority: 5, delayMs: 1000 });

// Print stats periodically
const statsInterval = setInterval(() => {
  console.log('\n[Stats]', queue.stats());
}, 1000);

setTimeout(() => {
  clearInterval(statsInterval);
  queue.stop();
  console.log('\n[Final Stats]', queue.stats());
  console.log('DLQ jobs:', queue.dlq.map(j => j.id));
}, 5000);

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

/**
 * INTERVIEW DISCUSSION:
 *
 * Q: How would you make this persistent (survive crashes)?
 * A: Use Redis (Bull/BullMQ) or a database to store jobs.
 *    Pull from Redis on startup to recover pending jobs.
 *
 * Q: How to distribute across multiple workers?
 * A: Workers poll a shared Redis queue (BullMQ pattern).
 *    BRPOPLPUSH for atomic job claiming.
 *
 * Q: How to handle infinite retry loops?
 * A: maxRetries + exponential backoff + DLQ for permanent failures.
 *    Alert on DLQ growth.
 */
