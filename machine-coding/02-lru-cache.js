/**
 * MACHINE CODING: LRU + LFU Cache
 *
 * LRU (Least Recently Used) — evict item not used for longest time
 * LFU (Least Frequently Used) — evict item used fewest times
 *
 * Both in O(1) get/put using doubly linked list + HashMap
 *
 * Run: node 02-lru-cache.js
 */

// ─────────────────────────────────────────────
// LRU CACHE — O(1) get and put
// Data structure: HashMap + Doubly Linked List
//
// List order: HEAD ↔ [most recent] ↔ ... ↔ [least recent] ↔ TAIL
// ─────────────────────────────────────────────
class LRUNode {
  constructor(key, value) {
    this.key = key;
    this.value = value;
    this.prev = null;
    this.next = null;
  }
}

class LRUCache {
  constructor(capacity) {
    this.capacity = capacity;
    this.map = new Map(); // key → node

    // Sentinel nodes (no data, just boundary markers)
    this.head = new LRUNode(null, null); // most recent side
    this.tail = new LRUNode(null, null); // least recent side
    this.head.next = this.tail;
    this.tail.prev = this.head;
  }

  get(key) {
    if (!this.map.has(key)) return -1;
    const node = this.map.get(key);
    this._moveToFront(node); // mark as recently used
    return node.value;
  }

  put(key, value) {
    if (this.map.has(key)) {
      const node = this.map.get(key);
      node.value = value;
      this._moveToFront(node);
    } else {
      if (this.map.size >= this.capacity) {
        // Evict least recently used (node before tail)
        const lru = this.tail.prev;
        this._removeNode(lru);
        this.map.delete(lru.key);
      }
      const newNode = new LRUNode(key, value);
      this._addToFront(newNode);
      this.map.set(key, newNode);
    }
  }

  _addToFront(node) {
    node.next = this.head.next;
    node.prev = this.head;
    this.head.next.prev = node;
    this.head.next = node;
  }

  _removeNode(node) {
    node.prev.next = node.next;
    node.next.prev = node.prev;
  }

  _moveToFront(node) {
    this._removeNode(node);
    this._addToFront(node);
  }

  // For debugging — returns keys from most to least recent
  toArray() {
    const result = [];
    let curr = this.head.next;
    while (curr !== this.tail) {
      result.push(`${curr.key}:${curr.value}`);
      curr = curr.next;
    }
    return result;
  }
}

// ─────────────────────────────────────────────
// LFU CACHE — O(1) get and put
// Data structure: HashMap<key, node> + HashMap<freq, DoublyLinkedList> + minFreq tracker
// ─────────────────────────────────────────────
class LFUCache {
  constructor(capacity) {
    this.capacity = capacity;
    this.minFreq = 0;
    this.keyMap = new Map();   // key → { value, freq }
    this.freqMap = new Map();  // freq → Set of keys (ordered by insertion = LRU within same freq)
  }

  _increment(key) {
    const node = this.keyMap.get(key);
    const { freq } = node;

    // Remove from current frequency bucket
    this.freqMap.get(freq).delete(key);
    if (this.freqMap.get(freq).size === 0) {
      this.freqMap.delete(freq);
      if (this.minFreq === freq) this.minFreq++;
    }

    // Add to next frequency bucket
    node.freq++;
    if (!this.freqMap.has(node.freq)) this.freqMap.set(node.freq, new Set());
    this.freqMap.get(node.freq).add(key);
  }

  get(key) {
    if (!this.keyMap.has(key)) return -1;
    this._increment(key);
    return this.keyMap.get(key).value;
  }

  put(key, value) {
    if (this.capacity <= 0) return;

    if (this.keyMap.has(key)) {
      this.keyMap.get(key).value = value;
      this._increment(key);
      return;
    }

    if (this.keyMap.size >= this.capacity) {
      // Evict LFU (and LRU within same freq — Set preserves insertion order)
      const minFreqKeys = this.freqMap.get(this.minFreq);
      const evictKey = minFreqKeys.values().next().value; // oldest in lowest freq
      minFreqKeys.delete(evictKey);
      if (minFreqKeys.size === 0) this.freqMap.delete(this.minFreq);
      this.keyMap.delete(evictKey);
    }

    this.keyMap.set(key, { value, freq: 1 });
    if (!this.freqMap.has(1)) this.freqMap.set(1, new Set());
    this.freqMap.get(1).add(key);
    this.minFreq = 1; // new items always start at freq 1
  }
}

// ─────────────────────────────────────────────
// LRU WITH TTL (Production-ready version)
// ─────────────────────────────────────────────
class LRUCacheWithTTL {
  constructor(capacity) {
    this.capacity = capacity;
    this.map = new Map();
    this.head = new LRUNode(null, null);
    this.tail = new LRUNode(null, null);
    this.head.next = this.tail;
    this.tail.prev = this.head;
  }

  get(key) {
    if (!this.map.has(key)) return -1;
    const node = this.map.get(key);

    // Check TTL expiry
    if (node.expiresAt && Date.now() > node.expiresAt) {
      this._removeNode(node);
      this.map.delete(key);
      return -1; // treat as cache miss
    }

    this._moveToFront(node);
    return node.value;
  }

  put(key, value, ttlMs = null) {
    if (this.map.has(key)) {
      const node = this.map.get(key);
      node.value = value;
      node.expiresAt = ttlMs ? Date.now() + ttlMs : null;
      this._moveToFront(node);
    } else {
      if (this.map.size >= this.capacity) {
        const lru = this.tail.prev;
        this._removeNode(lru);
        this.map.delete(lru.key);
      }
      const node = new LRUNode(key, value);
      node.expiresAt = ttlMs ? Date.now() + ttlMs : null;
      this._addToFront(node);
      this.map.set(key, node);
    }
  }

  _addToFront(node) { node.next = this.head.next; node.prev = this.head; this.head.next.prev = node; this.head.next = node; }
  _removeNode(node) { node.prev.next = node.next; node.next.prev = node.prev; }
  _moveToFront(node) { this._removeNode(node); this._addToFront(node); }
}

// ─────────────────────────────────────────────
// TESTS
// ─────────────────────────────────────────────
function testLRU() {
  console.log('=== LRU CACHE TEST ===');
  const cache = new LRUCache(3);

  cache.put('a', 1); console.log('put a:', cache.toArray()); // [a:1]
  cache.put('b', 2); console.log('put b:', cache.toArray()); // [b:2, a:1]
  cache.put('c', 3); console.log('put c:', cache.toArray()); // [c:3, b:2, a:1]
  cache.get('a');    console.log('get a:', cache.toArray()); // [a:1, c:3, b:2]  — a moved to front
  cache.put('d', 4); console.log('put d:', cache.toArray()); // [d:4, a:1, c:3]  — b evicted (LRU)

  console.log('get b (evicted):', cache.get('b')); // -1
  console.log('get a:', cache.get('a'));             // 1
}

function testLFU() {
  console.log('\n=== LFU CACHE TEST ===');
  const cache = new LFUCache(2);

  cache.put(1, 1); // freq: {1: [1]}
  cache.put(2, 2); // freq: {1: [1, 2]}
  console.log('get 1:', cache.get(1)); // 1, freq: {1: [2], 2: [1]}
  cache.put(3, 3); // evicts 2 (lowest freq, LRU within freq 1), freq: {1: [3], 2: [1]}
  console.log('get 2:', cache.get(2)); // -1 (evicted)
  console.log('get 3:', cache.get(3)); // 3
  cache.put(4, 4); // evicts 3 (freq 1), 1 has freq 2
  console.log('get 1:', cache.get(1)); // 1
  console.log('get 3:', cache.get(3)); // -1 (evicted)
  console.log('get 4:', cache.get(4)); // 4
}

function testTTL() {
  console.log('\n=== LRU WITH TTL TEST ===');
  const cache = new LRUCacheWithTTL(5);
  cache.put('x', 42, 100); // expires in 100ms
  console.log('immediately:', cache.get('x')); // 42
  setTimeout(() => {
    console.log('after 150ms:', cache.get('x')); // -1 (expired)
  }, 150);
}

testLRU();
testLFU();
testTTL();

/**
 * COMPLEXITY:
 *  LRU: O(1) get, O(1) put — HashMap for O(1) lookup, DLL for O(1) eviction
 *  LFU: O(1) get, O(1) put — two HashMaps + frequency tracking
 *
 * INTERVIEW FOLLOW-UPS:
 *  Q: How to make it thread-safe?
 *  A: Use locks (mutex) — in Node.js not needed for single-thread,
 *     but for shared memory (worker_threads) use Atomics or a message queue.
 *
 *  Q: Distributed LRU cache?
 *  A: Redis sorted sets — ZADD with timestamp, ZREMRANGEBYSCORE for expiry
 */
