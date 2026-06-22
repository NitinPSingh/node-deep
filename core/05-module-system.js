/**
 * TOPIC: Module System — CJS vs ESM, require() caching, circular deps
 *
 * Node.js has two module systems:
 *  - CJS (CommonJS): require() / module.exports — synchronous, default
 *  - ESM (ES Modules): import/export — async, use .mjs or "type":"module" in package.json
 */

// ─────────────────────────────────────────────
// 1. require() CACHING
// ─────────────────────────────────────────────
// require() caches modules after first load.
// Every subsequent require() of the same file returns the SAME object.

console.log('--- require() CACHING ---');

// require.cache holds all loaded modules
const cacheKeysBefore = Object.keys(require.cache).length;
require('path'); // first load
require('path'); // returns cached version — NOT re-executed
const cacheKeysAfter = Object.keys(require.cache).length;

console.log('cache grew by:', cacheKeysAfter - cacheKeysBefore, '(only 1 despite 2 requires)');

// PRACTICAL IMPLICATION: Singletons work naturally in CJS
// A module that exports a database connection pool is always the same instance

// Force re-require (clear cache first — useful in testing):
function requireFresh(modulePath) {
  delete require.cache[require.resolve(modulePath)];
  return require(modulePath);
}

// ─────────────────────────────────────────────
// 2. module.exports vs exports
// ─────────────────────────────────────────────
console.log('\n--- module.exports vs exports ---');

// exports is a REFERENCE to module.exports
// Assigning to exports directly breaks the reference!

// ✅ Correct:
// module.exports = { foo: 1 };
// exports.foo = 1;         // adds to existing module.exports object

// ❌ Broken:
// exports = { foo: 1 };   // creates new object, breaks reference to module.exports

// Demonstrate:
const m = require('module');
const fakeModule = { exports: {} };
const fakeExports = fakeModule.exports; // reference
// fakeExports = { foo: 1 }; ← breaks connection to fakeModule.exports
fakeExports.foo = 1;          // ✅ mutates same object
console.log(fakeModule.exports); // { foo: 1 }

// ─────────────────────────────────────────────
// 3. CJS CIRCULAR DEPENDENCIES
// ─────────────────────────────────────────────
// When A requires B and B requires A — Node.js returns a PARTIAL export
// of whichever module hasn't finished loading yet.

// Simulate circular dep behavior:
console.log('\n--- CIRCULAR DEPENDENCY ---');
// Imagine: a.js: const b = require('./b'); module.exports = { name: 'A', b }
//          b.js: const a = require('./a'); module.exports = { name: 'B', a }
// When b.js requires a.js, a.js hasn't finished yet → a is {} (empty)
// SOLUTION: Use lazy requires (require inside function) or restructure into a third module

function getCircularSolution() {
  // Instead of top-level require, require lazily:
  function useA() {
    const a = require('./some-module'); // only loaded when function is called
    return a;
  }
  return useA;
}

// ─────────────────────────────────────────────
// 4. CJS vs ESM side-by-side
// ─────────────────────────────────────────────
console.log('\n--- CJS vs ESM COMPARISON ---');

const comparison = {
  'CJS require()': {
    syntax: "const x = require('./x')",
    loading: 'Synchronous — blocks until loaded',
    dynamic: "require(variable) ← works",
    caching: 'Yes — by filename',
    this: 'module.exports object',
    'live bindings': 'No — snapshot of exports at require time',
  },
  'ESM import': {
    syntax: "import x from './x.mjs'",
    loading: 'Async — parsed statically before execution',
    dynamic: "import(variable) ← dynamic import() returns Promise",
    caching: 'Yes — by URL',
    this: 'undefined (strict mode always)',
    'live bindings': 'Yes — exported vars update automatically',
  }
};
console.table(comparison);

// ─────────────────────────────────────────────
// 5. Dynamic import() — works in both CJS and ESM
// ─────────────────────────────────────────────
// Use import() for lazy loading (code splitting, conditional imports)
async function loadModuleLazily(condition) {
  if (condition) {
    const { gzip } = await import('zlib'); // loads only when needed
    console.log('[dynamic import] zlib loaded:', typeof gzip);
  }
}
loadModuleLazily(true);

// ─────────────────────────────────────────────
// 6. __dirname and __filename (CJS only)
// ─────────────────────────────────────────────
console.log('\n--- __dirname & __filename ---');
console.log('__filename:', __filename);
console.log('__dirname:', __dirname);

// In ESM these don't exist — use:
// import { fileURLToPath } from 'url';
// import { dirname } from 'path';
// const __filename = fileURLToPath(import.meta.url);
// const __dirname = dirname(__filename);

// ─────────────────────────────────────────────
// 7. require.resolve — get full path without loading
// ─────────────────────────────────────────────
console.log('\nresolved path of "path" module:', require.resolve('path'));

/**
 * KEY TAKEAWAYS:
 * - require() is synchronous and cached — perfect for singletons (DB pools)
 * - Never assign to exports directly, always use module.exports or exports.x =
 * - Circular deps return partial exports — avoid with lazy require or restructuring
 * - ESM has live bindings, static analysis (tree-shaking), always strict mode
 * - Use dynamic import() for lazy loading in both CJS and ESM
 */
