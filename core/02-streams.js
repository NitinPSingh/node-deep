/**
 * TOPIC: Streams
 *
 * Streams let you process data piece-by-piece (chunks) without loading it all into memory.
 * 4 types: Readable, Writable, Duplex, Transform
 *
 * WHY STREAMS?
 *  Reading a 1GB file with fs.readFile() → 1GB in RAM
 *  Reading with streams              → only one chunk in RAM at a time
 *
 * BACKPRESSURE: when a writable can't keep up with a readable,
 * you must pause the readable or data piles up in memory.
 */

const { Readable, Writable, Transform, pipeline } = require('stream');
const { promisify } = require('util');
const pipelineAsync = promisify(pipeline);

// ─────────────────────────────────────────────
// 1. READABLE STREAM — custom data producer
// ─────────────────────────────────────────────
console.log('--- READABLE STREAM ---');

class CounterStream extends Readable {
  constructor(max) {
    super({ objectMode: false }); // objectMode: true allows non-Buffer chunks
    this.max = max;
    this.current = 1;
  }

  // _read() is called when the consumer is ready for more data
  _read() {
    if (this.current <= this.max) {
      // push() sends data downstream; push(null) signals end
      this.push(`Number: ${this.current}\n`);
      this.current++;
    } else {
      this.push(null); // EOF
    }
  }
}

const counter = new CounterStream(3);
counter.on('data', chunk => process.stdout.write(chunk));
counter.on('end', () => console.log('[CounterStream] done'));

// ─────────────────────────────────────────────
// 2. WRITABLE STREAM — custom data consumer
// ─────────────────────────────────────────────
console.log('\n--- WRITABLE STREAM ---');

class LogWritable extends Writable {
  _write(chunk, encoding, callback) {
    // callback MUST be called to signal chunk was processed
    // passing an error to callback signals a write error
    console.log(`[LogWritable] received: ${chunk.toString().trim()}`);
    callback(); // ready for next chunk
  }
}

const logWriter = new LogWritable();
logWriter.write('hello\n');
logWriter.write('world\n');
logWriter.end(); // signals no more data will be written

// ─────────────────────────────────────────────
// 3. TRANSFORM STREAM — reads + modifies + writes
// ─────────────────────────────────────────────
console.log('\n--- TRANSFORM STREAM ---');

class UpperCaseTransform extends Transform {
  _transform(chunk, encoding, callback) {
    // push() sends transformed data to the readable side
    this.push(chunk.toString().toUpperCase());
    callback();
  }
}

const upper = new UpperCaseTransform();
upper.write('hello from transform\n');
upper.on('data', d => process.stdout.write(d)); // HELLO FROM TRANSFORM

// ─────────────────────────────────────────────
// 4. PIPELINE — the right way to chain streams
// ─────────────────────────────────────────────
// pipe() is simpler but has a bug: errors don't auto-destroy all streams
// pipeline() handles cleanup on error automatically

async function runPipeline() {
  const source = new CounterStream(5);
  const transform = new UpperCaseTransform();
  const sink = new LogWritable();

  try {
    await pipelineAsync(source, transform, sink);
    console.log('\n[pipeline] completed successfully');
  } catch (err) {
    console.error('[pipeline] error:', err);
  }
}

setImmediate(runPipeline); // run after sync code above

// ─────────────────────────────────────────────
// 5. BACKPRESSURE demonstration
// ─────────────────────────────────────────────
class SlowWritable extends Writable {
  constructor() {
    // highWaterMark: buffer limit before write() returns false (pause signal)
    super({ highWaterMark: 1 }); // 1 byte — tiny buffer to show backpressure
  }
  _write(chunk, enc, cb) {
    setTimeout(() => {
      process.stdout.write(`[slow] ${chunk}`);
      cb();
    }, 100); // simulate slow consumer
  }
}

function writeWithBackpressure(writable, data) {
  for (const item of data) {
    const canContinue = writable.write(item + '\n');
    if (!canContinue) {
      // write() returned false → stop writing until 'drain' event
      console.log('[backpressure] pausing — buffer full');
      writable.once('drain', () => {
        console.log('[backpressure] drain event — resuming');
      });
    }
  }
  writable.end();
}

// Uncomment to see backpressure in action:
// writeWithBackpressure(new SlowWritable(), ['a', 'b', 'c', 'd', 'e']);

/**
 * KEY TAKEAWAYS:
 * - Always use pipeline() over pipe() for proper error handling
 * - Respect backpressure: check write() return value; listen for 'drain'
 * - Transform streams are perfect for: compression, encryption, parsing
 * - objectMode: true lets you stream JS objects instead of Buffers
 */
