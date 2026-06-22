/**
 * TOPIC: Buffer & Memory Management
 *
 * Buffer: fixed-size chunk of raw binary memory (outside V8 heap)
 * Used for: file I/O, network packets, crypto, binary protocols
 *
 * V8 Heap limits:
 *  - Default ~1.5GB on 64-bit systems
 *  - Increase with: node --max-old-space-size=4096 app.js (4GB)
 *  - Buffers live OUTSIDE the heap — no V8 GC overhead
 */

// ─────────────────────────────────────────────
// 1. CREATING BUFFERS
// ─────────────────────────────────────────────
console.log('--- CREATING BUFFERS ---');

// Allocate zeroed buffer (safe — all bytes set to 0)
const safe = Buffer.alloc(10);
console.log('alloc (zeroed):', safe); // <Buffer 00 00 00 00 ...>

// Allocate uninitialized buffer (fast — may contain old memory data)
// Use only when you immediately write to it
const unsafe = Buffer.allocUnsafe(10);
console.log('allocUnsafe (may have garbage):', unsafe);

// From string
const fromStr = Buffer.from('hello world', 'utf8');
console.log('from string:', fromStr); // <Buffer 68 65 6c 6c 6f ...>
console.log('back to string:', fromStr.toString('utf8')); // hello world
console.log('as hex:', fromStr.toString('hex'));
console.log('as base64:', fromStr.toString('base64'));

// From array of bytes
const fromArr = Buffer.from([0x48, 0x69, 0x21]); // Hi!
console.log('from bytes:', fromArr.toString()); // Hi!

// ─────────────────────────────────────────────
// 2. BUFFER OPERATIONS
// ─────────────────────────────────────────────
console.log('\n--- BUFFER OPERATIONS ---');

const buf = Buffer.alloc(16);

// Write at specific offset
buf.writeUInt32BE(42, 0);   // write 32-bit uint big-endian at byte 0
buf.writeUInt32LE(99, 4);   // write 32-bit uint little-endian at byte 4
buf.write('hello', 8);      // write string at byte 8

console.log('read uint32 BE:', buf.readUInt32BE(0)); // 42
console.log('read uint32 LE:', buf.readUInt32LE(4)); // 99
console.log('read string:', buf.toString('utf8', 8, 13)); // hello

// Slice (shares memory — NOT a copy!)
const slice = buf.slice(0, 4);
slice[0] = 0xFF;
console.log('original buf[0] also changed:', buf[0] === 0xFF); // true! shared memory

// Copy (actual copy)
const copy = Buffer.alloc(4);
buf.copy(copy, 0, 0, 4);

// Concat multiple buffers
const combined = Buffer.concat([
  Buffer.from('Hello '),
  Buffer.from('World')
]);
console.log('concat:', combined.toString());

// Compare
const a = Buffer.from('ABC');
const b = Buffer.from('ABD');
console.log('compare:', Buffer.compare(a, b)); // -1 (a < b)

// ─────────────────────────────────────────────
// 3. BUFFER vs STRING encoding
// ─────────────────────────────────────────────
console.log('\n--- ENCODING ---');
const encodings = ['utf8', 'utf16le', 'latin1', 'base64', 'hex', 'ascii'];
const text = 'Hello';

encodings.forEach(enc => {
  const buf = Buffer.from(text, enc === 'base64' ? 'utf8' : enc);
  console.log(`${enc}: length=${buf.length}, hex=${buf.slice(0, 4).toString('hex')}`);
});

// ─────────────────────────────────────────────
// 4. MEMORY MANAGEMENT
// ─────────────────────────────────────────────
console.log('\n--- MEMORY MANAGEMENT ---');

function memoryInfo() {
  const mem = process.memoryUsage();
  return {
    rss: `${(mem.rss / 1024 / 1024).toFixed(1)}MB`,         // total process memory
    heapUsed: `${(mem.heapUsed / 1024 / 1024).toFixed(1)}MB`,// JS heap used
    heapTotal: `${(mem.heapTotal / 1024 / 1024).toFixed(1)}MB`,// JS heap total
    external: `${(mem.external / 1024 / 1024).toFixed(1)}MB`, // C++ / Buffer memory
  };
}

console.log('before:', memoryInfo());

// Allocate large buffer (goes outside V8 heap → shows in 'external')
const bigBuf = Buffer.alloc(50 * 1024 * 1024); // 50MB
console.log('after 50MB buffer:', memoryInfo());

// ─────────────────────────────────────────────
// 5. MEMORY LEAK PATTERNS
// ─────────────────────────────────────────────
console.log('\n--- MEMORY LEAK PATTERNS ---');

// ❌ LEAK 1: Global variables accumulating data
// const cache = {}; // if keys are never deleted — memory grows forever

// ❌ LEAK 2: Forgotten event listeners
// const emitter = new EventEmitter();
// setInterval(() => emitter.on('data', () => {}), 100); // adds listeners forever!
// Fix: emitter.removeListener() or emitter.setMaxListeners(0)

// ❌ LEAK 3: Closures holding large objects
function createLeak() {
  const bigData = Buffer.alloc(10 * 1024 * 1024); // 10MB
  return function() {
    // bigData is captured in this closure even if we don't use it
    return 'result';
  };
}
// Fix: nullify references once done
// let fn = createLeak();
// fn = null; // allows GC to collect bigData

// ✅ DETECTING LEAKS:
// 1. node --inspect app.js → Chrome DevTools → Memory tab → heap snapshot
// 2. clinic.js: `clinic doctor -- node app.js`
// 3. heapdump package: take snapshots and compare

// ─────────────────────────────────────────────
// 6. Typed Arrays with SharedArrayBuffer (for worker threads)
// ─────────────────────────────────────────────
console.log('\n--- TYPED ARRAYS ---');

const sab = new SharedArrayBuffer(16);      // shared between threads
const int32 = new Int32Array(sab);           // view into the buffer
const float64 = new Float64Array(sab);       // different view, same memory!

int32[0] = 255;
console.log('Int32Array[0]:', int32[0]);
// Float64Array sees the same bytes differently
console.log('SharedArrayBuffer byteLength:', sab.byteLength);

// Thread-safe operations with Atomics
Atomics.store(int32, 0, 42);              // atomic write
const val = Atomics.load(int32, 0);       // atomic read
console.log('Atomics.load:', val);         // 42
Atomics.add(int32, 0, 8);                 // atomic increment
console.log('after Atomics.add:', int32[0]); // 50

/**
 * KEY TAKEAWAYS:
 * - Use Buffer.alloc() for safety, Buffer.allocUnsafe() only when immediately writing
 * - Buffer.slice() shares memory — modifications affect original
 * - Buffers live outside V8 heap — no GC pause for large binary data
 * - Common leak patterns: globals, forgotten listeners, closures over large objects
 * - Monitor memory: process.memoryUsage(), --inspect flag, clinic.js
 * - SharedArrayBuffer + Atomics = thread-safe shared memory for worker_threads
 */
