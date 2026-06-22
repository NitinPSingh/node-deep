/**
 * TOPIC: EventEmitter
 *
 * EventEmitter is the core of Node.js's event-driven architecture.
 * HTTP servers, streams, child processes — all extend EventEmitter.
 *
 * PATTERN: Observer / Pub-Sub within a single process
 */

const { EventEmitter } = require('events');

// ─────────────────────────────────────────────
// 1. BASIC USAGE
// ─────────────────────────────────────────────
console.log('--- BASIC EventEmitter ---');

const emitter = new EventEmitter();

// Register listener
emitter.on('greet', (name) => {
  console.log(`Hello, ${name}!`);
});

// Register once-only listener
emitter.once('init', () => {
  console.log('init runs only once');
});

// Emit events
emitter.emit('greet', 'Alice'); // Hello, Alice!
emitter.emit('greet', 'Bob');   // Hello, Bob!
emitter.emit('init');           // runs
emitter.emit('init');           // ignored — already removed

// ─────────────────────────────────────────────
// 2. REMOVING LISTENERS
// ─────────────────────────────────────────────
console.log('\n--- REMOVING LISTENERS ---');

const handler = (data) => console.log('handler:', data);
emitter.on('data', handler);
emitter.emit('data', 'first'); // handler called

emitter.removeListener('data', handler); // same as emitter.off('data', handler)
emitter.emit('data', 'second'); // handler NOT called — removed

// Remove ALL listeners for an event
emitter.removeAllListeners('greet');

// ─────────────────────────────────────────────
// 3. MEMORY LEAK — too many listeners
// ─────────────────────────────────────────────
console.log('\n--- MEMORY LEAK PREVENTION ---');

// Default max listeners = 10. Exceeding prints a warning.
// Increase if you legitimately need more:
emitter.setMaxListeners(20);

// Or globally (not recommended):
// EventEmitter.defaultMaxListeners = 20;

// Check listener count
console.log('listener count for greet:', emitter.listenerCount('greet')); // 0 (we removed all)

// Get all listeners
emitter.on('test', () => {});
emitter.on('test', () => {});
console.log('test listeners:', emitter.listeners('test').length); // 2

// ─────────────────────────────────────────────
// 4. ERROR EVENTS — special behavior
// ─────────────────────────────────────────────
// If 'error' event is emitted with no listener → Node.js THROWS (crashes!)
// Always add an 'error' listener

const safeEmitter = new EventEmitter();
safeEmitter.on('error', (err) => {
  console.log('[error handler]', err.message); // handled gracefully
});
safeEmitter.emit('error', new Error('something went wrong'));

// ─────────────────────────────────────────────
// 5. CUSTOM CLASS extending EventEmitter
// ─────────────────────────────────────────────
console.log('\n--- CUSTOM EventEmitter CLASS ---');

class DataStore extends EventEmitter {
  constructor() {
    super();
    this._data = {};
  }

  set(key, value) {
    const oldValue = this._data[key];
    this._data[key] = value;
    this.emit('change', { key, oldValue, newValue: value }); // notify listeners
    if (oldValue === undefined) {
      this.emit('add', { key, value }); // specific event for new keys
    }
  }

  get(key) {
    return this._data[key];
  }

  delete(key) {
    const value = this._data[key];
    delete this._data[key];
    this.emit('delete', { key, value });
  }
}

const store = new DataStore();

store.on('add', ({ key, value }) => console.log(`[add] ${key} = ${value}`));
store.on('change', ({ key, oldValue, newValue }) =>
  console.log(`[change] ${key}: ${oldValue} → ${newValue}`)
);
store.on('delete', ({ key }) => console.log(`[delete] ${key}`));

store.set('name', 'Alice'); // [add], [change]
store.set('name', 'Bob');   // [change]
store.delete('name');        // [delete]

// ─────────────────────────────────────────────
// 6. ASYNC EVENT HANDLING
// ─────────────────────────────────────────────
console.log('\n--- ASYNC LISTENERS ---');

// EventEmitter does NOT await async listeners!
// This is a common gotcha:

const asyncEmitter = new EventEmitter();

asyncEmitter.on('process', async (data) => {
  await delay(100);
  console.log('[async listener] processed:', data);
  // If this throws, it becomes unhandledRejection — not 'error' event!
});

asyncEmitter.emit('process', 'payload');
console.log('emit returned — async listener not awaited');

// ✅ Safe pattern: wrap async listener with error handling
asyncEmitter.on('safe-process', (data) => {
  Promise.resolve()
    .then(async () => {
      await delay(50);
      console.log('[safe async] processed:', data);
    })
    .catch(err => asyncEmitter.emit('error', err)); // route to error event
});

asyncEmitter.emit('safe-process', 'safe payload');

// ─────────────────────────────────────────────
// 7. EVENT EMITTER vs STREAMS vs PROMISES
// ─────────────────────────────────────────────
// EventEmitter: many events of different types over time (open-ended)
// Streams:      continuous data flow (specialized EventEmitter)
// Promises:     single async result (one-time resolution)

// Convert EventEmitter event to Promise (wait for one event):
function waitForEvent(emitter, event) {
  return new Promise((resolve, reject) => {
    emitter.once(event, resolve);
    emitter.once('error', reject); // cleanup on error
  });
}

// Convert to AsyncIterator (for multiple events):
async function* eventsToAsyncIter(emitter, event) {
  while (true) {
    yield await waitForEvent(emitter, event);
  }
}

// Node.js has a built-in: events.on(emitter, 'event') → AsyncIterator
const { on } = require('events');
async function consumeEvents() {
  const source = new EventEmitter();
  setTimeout(() => { source.emit('msg', 1); source.emit('msg', 2); source.emit('close'); }, 10);

  for await (const [msg] of on(source, 'msg')) {
    console.log('[events.on] received:', msg);
    if (msg === 2) break; // stop listening
  }
}

setImmediate(consumeEvents);

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

/**
 * KEY TAKEAWAYS:
 * - Always add 'error' listener — unhandled error event crashes the process
 * - Default max listeners = 10, increase with setMaxListeners()
 * - async listeners are fire-and-forget — errors become unhandledRejections
 * - once() is auto-removed after first emit
 * - events.on(emitter, 'event') gives an AsyncIterator for for-await loops
 */
