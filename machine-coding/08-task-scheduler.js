/**
 * MACHINE CODING: Task Scheduler (Cron-like)
 *
 * Features:
 * - One-time scheduled tasks (run at specific time)
 * - Recurring tasks (cron expressions simplified: interval-based)
 * - Task cancellation
 * - Min-heap for efficient next-task lookup (O(log n))
 * - Missed execution handling
 *
 * Run: node 08-task-scheduler.js
 */

// ─────────────────────────────────────────────
// MIN-HEAP (by next execution time)
// ─────────────────────────────────────────────
class MinHeap {
  constructor() {
    this.heap = [];
  }

  push(task) {
    this.heap.push(task);
    this._bubbleUp(this.heap.length - 1);
  }

  pop() {
    if (!this.heap.length) return null;
    const top = this.heap[0];
    const last = this.heap.pop();
    if (this.heap.length) {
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
      if (this.heap[i].nextRun < this.heap[parent].nextRun) {
        [this.heap[i], this.heap[parent]] = [this.heap[parent], this.heap[i]];
        i = parent;
      } else break;
    }
  }

  _sinkDown(i) {
    const n = this.heap.length;
    while (true) {
      let min = i;
      const l = 2 * i + 1, r = 2 * i + 2;
      if (l < n && this.heap[l].nextRun < this.heap[min].nextRun) min = l;
      if (r < n && this.heap[r].nextRun < this.heap[min].nextRun) min = r;
      if (min !== i) {
        [this.heap[i], this.heap[min]] = [this.heap[min], this.heap[i]];
        i = min;
      } else break;
    }
  }

  removeById(id) {
    const idx = this.heap.findIndex(t => t.id === id);
    if (idx === -1) return false;
    this.heap.splice(idx, 1);
    // Re-heapify (rebuild — O(n) but acceptable for cancel operations)
    this.heap = [...this.heap];
    for (let i = Math.floor(this.heap.length / 2) - 1; i >= 0; i--) this._sinkDown(i);
    return true;
  }
}

// ─────────────────────────────────────────────
// SCHEDULER
// ─────────────────────────────────────────────
class TaskScheduler {
  constructor() {
    this.heap = new MinHeap();
    this.tasks = new Map();    // id → task
    this.running = false;
    this._timerId = null;
  }

  /**
   * Schedule a one-time task
   * @param {string} id
   * @param {Date|number} runAt - Date object or timestamp
   * @param {Function} fn
   */
  scheduleAt(id, runAt, fn) {
    const nextRun = runAt instanceof Date ? runAt.getTime() : runAt;
    return this._addTask({ id, type: 'once', nextRun, fn });
  }

  /**
   * Schedule a task to run after a delay
   * @param {string} id
   * @param {number} delayMs
   * @param {Function} fn
   */
  scheduleAfter(id, delayMs, fn) {
    return this.scheduleAt(id, Date.now() + delayMs, fn);
  }

  /**
   * Schedule a recurring task
   * @param {string} id
   * @param {number} intervalMs - how often to run
   * @param {Function} fn
   * @param {Object} options
   * @param {boolean} options.runImmediately - run right away on first schedule
   * @param {Date} options.startAt - when to start
   * @param {Date} options.endAt - when to stop
   */
  scheduleInterval(id, intervalMs, fn, options = {}) {
    const firstRun = options.runImmediately
      ? Date.now()
      : (options.startAt ? options.startAt.getTime() : Date.now() + intervalMs);

    return this._addTask({
      id, type: 'interval', intervalMs, fn,
      nextRun: firstRun,
      endAt: options.endAt ? options.endAt.getTime() : null,
    });
  }

  /**
   * Cron-style scheduling (simplified — supports predefined patterns)
   * @param {string} id
   * @param {string} cronPattern - 'every-minute', 'every-hour', 'daily', 'weekly'
   * @param {Function} fn
   */
  scheduleCron(id, cronPattern, fn) {
    const intervals = {
      'every-second': 1_000,
      'every-minute': 60_000,
      'every-hour':   3_600_000,
      'daily':        86_400_000,
      'weekly':       604_800_000,
    };

    const ms = intervals[cronPattern];
    if (!ms) throw new Error(`Unknown cron pattern: ${cronPattern}. Valid: ${Object.keys(intervals).join(', ')}`);
    return this.scheduleInterval(id, ms, fn);
  }

  /**
   * Cancel a scheduled task
   */
  cancel(id) {
    const removed = this.heap.removeById(id);
    this.tasks.delete(id);
    if (removed) {
      console.log(`[Scheduler] cancelled task: ${id}`);
      this._reschedule();
    }
    return removed;
  }

  /**
   * Get task info
   */
  getTask(id) { return this.tasks.get(id); }

  /**
   * List all scheduled tasks
   */
  listTasks() {
    return [...this.tasks.values()].map(t => ({
      id: t.id,
      type: t.type,
      nextRun: new Date(t.nextRun).toISOString(),
      intervalMs: t.intervalMs,
    }));
  }

  start() {
    this.running = true;
    this._tick();
    console.log('[Scheduler] started');
    return this;
  }

  stop() {
    this.running = false;
    clearTimeout(this._timerId);
    console.log('[Scheduler] stopped');
  }

  // ── INTERNALS ─────────────────────────────

  _addTask(task) {
    if (this.tasks.has(task.id)) this.cancel(task.id); // replace existing
    this.tasks.set(task.id, task);
    this.heap.push(task);
    console.log(`[Scheduler] added task "${task.id}" (${task.type}) next run: ${new Date(task.nextRun).toISOString()}`);
    this._reschedule();
    return task.id;
  }

  _tick() {
    if (!this.running) return;
    clearTimeout(this._timerId);

    const now = Date.now();

    // Execute all due tasks
    while (this.heap.peek() && this.heap.peek().nextRun <= now) {
      const task = this.heap.pop();
      if (!this.tasks.has(task.id)) continue; // was cancelled

      this._executeTask(task, now);

      if (task.type === 'interval') {
        // Check if still active
        if (task.endAt && now >= task.endAt) {
          this.tasks.delete(task.id);
          console.log(`[Scheduler] task "${task.id}" expired`);
        } else {
          // Handle missed executions: skip to next future slot
          let nextRun = task.nextRun + task.intervalMs;
          while (nextRun <= now) nextRun += task.intervalMs; // catch up
          task.nextRun = nextRun;
          this.heap.push(task);
        }
      } else {
        // 'once' — remove after execution
        this.tasks.delete(task.id);
      }
    }

    this._reschedule();
  }

  _reschedule() {
    clearTimeout(this._timerId);
    if (!this.running) return;

    const next = this.heap.peek();
    if (!next) return;

    const delay = Math.max(0, next.nextRun - Date.now());
    this._timerId = setTimeout(() => this._tick(), delay);
  }

  async _executeTask(task, scheduledTime) {
    const lag = Date.now() - scheduledTime;
    console.log(`[Scheduler] running "${task.id}" (lag: ${lag}ms)`);
    try {
      await task.fn({ id: task.id, scheduledAt: new Date(scheduledTime) });
    } catch (err) {
      console.error(`[Scheduler] task "${task.id}" threw:`, err.message);
    }
  }
}

// ─────────────────────────────────────────────
// DEMO
// ─────────────────────────────────────────────
const scheduler = new TaskScheduler();
scheduler.start();

// One-time task — runs in 500ms
scheduler.scheduleAfter('cleanup', 500, async ({ id, scheduledAt }) => {
  console.log(`  [${id}] cleaning up temp files... scheduled at ${scheduledAt.toISOString()}`);
});

// Recurring task — every second
scheduler.scheduleInterval('heartbeat', 1000, async ({ id }) => {
  console.log(`  [${id}] ❤️  ping`);
}, { runImmediately: true });

// Cron-style
scheduler.scheduleCron('minutely-report', 'every-second', async ({ id }) => {
  console.log(`  [${id}] generating report... ${new Date().toLocaleTimeString()}`);
});

// Cancel after 3.5s
setTimeout(() => {
  scheduler.cancel('minutely-report');
  scheduler.cancel('heartbeat');
}, 3500);

// Stop scheduler after 5s
setTimeout(() => {
  scheduler.stop();
  console.log('\n[Final tasks]', scheduler.listTasks());
}, 5000);

/**
 * INTERVIEW DISCUSSION:
 *
 * Q: Why use a Min-Heap?
 * A: Next task to run is always the minimum. Peek is O(1), push/pop O(log n).
 *    Alternative: sorted array (O(n) insert) or naive setTimeout per task (works for small scale).
 *
 * Q: What if server restarts?
 * A: Persist scheduled tasks to DB (with nextRun timestamp).
 *    On startup, load pending tasks and re-schedule them.
 *    Handle missed runs (tasks whose nextRun < now).
 *
 * Q: How to distribute across multiple servers?
 * A: Use a distributed lock (Redis SETNX) so only one server runs each task.
 *    Or use a dedicated scheduler service (Bull's repeatable jobs, Agenda).
 *
 * Q: What about timezone support for daily tasks?
 * A: Use a proper cron library (node-cron, croner) that handles DST/timezone.
 */
