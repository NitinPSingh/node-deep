/**
 * TOPIC: Profiling & Performance Measurement
 *
 * Tools:
 *  - process.hrtime.bigint()     — nanosecond precision timing
 *  - Performance API             — W3C standard in Node.js
 *  - --prof flag                 — V8 CPU profiler
 *  - --inspect                   — Chrome DevTools profiler
 *  - clinic.js                   — automated flame graphs
 */

const { performance, PerformanceObserver } = require('perf_hooks');

// ─────────────────────────────────────────────
// 1. HIGH-RESOLUTION TIMING
// ─────────────────────────────────────────────
console.log('--- TIMING ---');

// process.hrtime.bigint() — nanoseconds, monotonic clock (not wall clock)
function measureNs(fn, label) {
  const start = process.hrtime.bigint();
  fn();
  const end = process.hrtime.bigint();
  console.log(`${label}: ${(end - start) / 1_000_000n}ms (${end - start}ns)`);
}

measureNs(() => {
  let sum = 0;
  for (let i = 0; i < 1_000_000; i++) sum += i;
}, 'million-sum');

// performance.now() — milliseconds with sub-ms precision
function measureMs(fn, label) {
  const start = performance.now();
  fn();
  const end = performance.now();
  console.log(`${label}: ${(end - start).toFixed(3)}ms`);
}

measureMs(() => JSON.parse(JSON.stringify({ a: 1, b: [1, 2, 3] })), 'JSON round-trip');

// ─────────────────────────────────────────────
// 2. PERFORMANCE MARKS & MEASURES (W3C API)
// ─────────────────────────────────────────────
console.log('\n--- PERFORMANCE MARKS ---');

// Observer to print all measures
const obs = new PerformanceObserver((list) => {
  list.getEntries().forEach(entry => {
    console.log(`  [perf] ${entry.name}: ${entry.duration.toFixed(2)}ms`);
  });
});
obs.observe({ entryTypes: ['measure', 'mark'] });

performance.mark('start-work');
// ... do work ...
let sum = 0; for (let i = 0; i < 100_000; i++) sum += Math.sqrt(i);
performance.mark('end-work');
performance.measure('compute-work', 'start-work', 'end-work');

// Clean up
setTimeout(() => obs.disconnect(), 100);

// ─────────────────────────────────────────────
// 3. BENCHMARKING UTILITY
// ─────────────────────────────────────────────
async function benchmark(label, iterations, fn) {
  // Warmup (JIT compilation)
  for (let i = 0; i < Math.min(10, iterations); i++) await fn(i);

  const times = [];
  for (let i = 0; i < iterations; i++) {
    const start = process.hrtime.bigint();
    await fn(i);
    times.push(Number(process.hrtime.bigint() - start) / 1_000_000);
  }

  times.sort((a, b) => a - b);
  const mean = times.reduce((s, t) => s + t, 0) / times.length;
  const p50 = times[Math.floor(times.length * 0.5)];
  const p95 = times[Math.floor(times.length * 0.95)];
  const p99 = times[Math.floor(times.length * 0.99)];

  console.log(`\n[${label}] over ${iterations} iterations:`);
  console.log(`  mean: ${mean.toFixed(2)}ms, p50: ${p50.toFixed(2)}ms, p95: ${p95.toFixed(2)}ms, p99: ${p99.toFixed(2)}ms`);
  console.log(`  min: ${times[0].toFixed(2)}ms, max: ${times[times.length-1].toFixed(2)}ms`);
}

// ─────────────────────────────────────────────
// 4. COMPARING APPROACHES
// ─────────────────────────────────────────────
const data = Array.from({ length: 10_000 }, (_, i) => ({ id: i, value: Math.random() }));

(async () => {
  console.log('\n--- BENCHMARK: array operations ---');

  await benchmark('for loop', 100, () => {
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i].value;
    return sum;
  });

  await benchmark('forEach', 100, () => {
    let sum = 0;
    data.forEach(d => sum += d.value);
    return sum;
  });

  await benchmark('reduce', 100, () => {
    return data.reduce((s, d) => s + d.value, 0);
  });

  console.log('\n--- BENCHMARK: JSON vs structuredClone ---');

  await benchmark('JSON deep clone', 100, () => JSON.parse(JSON.stringify(data[0])));
  await benchmark('structuredClone', 100, () => structuredClone(data[0]));

  console.log('\n--- BENCHMARK: string concat ---');
  const words = ['hello', 'world', 'foo', 'bar', 'baz'];

  await benchmark('string += concat (BAD)', 100, () => {
    let s = '';
    for (let i = 0; i < 1000; i++) s += words[i % 5]; // creates new string each time
    return s;
  });

  await benchmark('array.join (GOOD)', 100, () => {
    const parts = [];
    for (let i = 0; i < 1000; i++) parts.push(words[i % 5]);
    return parts.join('');
  });
})();

// ─────────────────────────────────────────────
// 5. MEMORY PROFILING
// ─────────────────────────────────────────────
function snapshotMemory(label) {
  const m = process.memoryUsage();
  console.log(`\n[memory:${label}]`);
  console.log(`  heapUsed:  ${(m.heapUsed  / 1024 / 1024).toFixed(1)}MB`);
  console.log(`  heapTotal: ${(m.heapTotal / 1024 / 1024).toFixed(1)}MB`);
  console.log(`  rss:       ${(m.rss       / 1024 / 1024).toFixed(1)}MB`);
  console.log(`  external:  ${(m.external  / 1024 / 1024).toFixed(1)}MB`);
}

snapshotMemory('baseline');

// Force GC if running with --expose-gc flag:
// node --expose-gc 01-profiling.js
if (global.gc) {
  global.gc();
  snapshotMemory('after-gc');
} else {
  console.log('\nTip: run with --expose-gc to enable manual GC triggering');
}

/**
 * PROFILING COMMANDS:
 *
 * CPU profiling:
 *   node --prof app.js               → generates isolate-*.log
 *   node --prof-process isolate.log  → human-readable output
 *
 * DevTools profiling:
 *   node --inspect app.js            → open chrome://inspect
 *   node --inspect-brk app.js        → pause at start (attach debugger first)
 *
 * clinic.js:
 *   npm i -g clinic
 *   clinic doctor -- node app.js     → automated analysis
 *   clinic flame -- node app.js      → flame graph
 *   clinic bubbleprof -- node app.js → async operations visualization
 *
 * 0x profiler:
 *   npm i -g 0x
 *   0x app.js                        → interactive flame graph
 */
