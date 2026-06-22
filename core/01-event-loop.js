/**
 * TOPIC: Event Loop
 *
 * Node.js is single-threaded but handles concurrency via the EVENT LOOP.
 * The event loop is powered by libuv and runs in phases.
 *
 * PHASES (in order):
 *  1. timers       — executes setTimeout / setInterval callbacks
 *  2. pending I/O  — I/O callbacks deferred from previous iteration
 *  3. idle/prepare — internal use
 *  4. poll         — retrieve new I/O events; block here if nothing else to do
 *  5. check        — setImmediate callbacks
 *  6. close        — close event callbacks (e.g., socket.on('close'))
 *
 * MICROTASK QUEUE (runs between EVERY phase):
 *  - process.nextTick()  ← highest priority
 *  - Promise callbacks   ← second priority
 *
 * EXERCISE: Predict the output order before running.
 */

console.log('--- PHASE DEMONSTRATION ---');

// Macro tasks
setTimeout(() => console.log('[setTimeout] fires in timers phase'), 0);
setImmediate(() => console.log('[setImmediate] fires in check phase'));

// Microtasks — always before the next phase
Promise.resolve().then(() => console.log('[Promise.then] microtask queue'));
process.nextTick(() => console.log('[nextTick] highest priority microtask'));

console.log('[sync] runs first — synchronous code');

/**
 * Expected output:
 *  [sync] runs first
 *  [nextTick] highest priority microtask
 *  [Promise.then] microtask queue
 *  [setTimeout] fires in timers phase      ← macro task
 *  [setImmediate] fires in check phase     ← macro task
 *
 * NOTE: setTimeout(fn, 0) vs setImmediate — order can vary UNLESS inside an I/O callback.
 * Inside an I/O callback, setImmediate ALWAYS fires before setTimeout.
 */

console.log('\n--- INSIDE I/O CALLBACK: setImmediate always wins ---');
const fs = require('fs');
fs.readFile(__filename, () => {
  setTimeout(() => console.log('[I/O] setTimeout'), 0);
  setImmediate(() => console.log('[I/O] setImmediate — always first here'));
});

// ─────────────────────────────────────────────
// EXERCISE 1: Nested nextTick — can starve the event loop!
// ─────────────────────────────────────────────
console.log('\n--- NESTED nextTick STARVATION ---');
let count = 0;
function recursiveNextTick() {
  if (count >= 3) return;
  count++;
  console.log(`nextTick #${count}`);
  process.nextTick(recursiveNextTick); // schedules itself — blocks I/O until done!
}
process.nextTick(recursiveNextTick);

// ─────────────────────────────────────────────
// EXERCISE 2: Microtask ordering within phases
// ─────────────────────────────────────────────
console.log('\n--- MICROTASK ORDERING ---');
Promise.resolve()
  .then(() => {
    console.log('[P1] first .then');
    process.nextTick(() => console.log('[P1->nextTick] scheduled inside Promise'));
    return Promise.resolve();
  })
  .then(() => console.log('[P2] second .then — runs after nextTick above'));

/**
 * KEY TAKEAWAYS:
 * - nextTick drains completely before Promises
 * - Both drain before moving to the next event loop phase
 * - Never do infinite recursion with nextTick — it will block I/O
 * - setImmediate is safer for recursive async operations
 */
