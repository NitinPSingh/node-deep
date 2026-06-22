# node-deep — SDE2/SDE3 Node.js Interview Prep

## Structure

```
node-deep/
├── core/                         # Node.js internals
│   ├── 01-event-loop.js          # Phases, nextTick, setImmediate, microtasks
│   ├── 02-streams.js             # Readable, Writable, Transform, backpressure
│   ├── 03-cluster-worker-threads.js  # Multi-core: cluster vs worker_threads
│   ├── 04-libuv-io.js            # libuv thread pool, non-blocking I/O
│   ├── 05-module-system.js       # CJS vs ESM, require caching, circular deps
│   └── 06-buffer-memory.js       # Buffer, memory leaks, SharedArrayBuffer
│
├── async-patterns/
│   ├── 01-promise-patterns.js    # all/allSettled/race/any, concurrency control
│   ├── 02-async-await.js         # error handling patterns, common mistakes
│   └── 03-event-emitter.js       # EventEmitter, custom classes, async listeners
│
├── architecture/
│   ├── 01-rest-api-design.js     # Status codes, versioning, pagination, idempotency
│   ├── 02-rate-limiting.js       # Fixed/sliding window, token bucket
│   ├── 03-caching.js             # LRU, cache-aside, write-through, stampede
│   ├── 04-event-driven.js        # Event bus, message queue, outbox, event sourcing
│   └── 05-database-patterns.js   # Connection pooling, repo pattern, N+1, DataLoader
│
├── performance/
│   ├── 01-profiling.js           # hrtime, Performance API, benchmarking
│   ├── 02-memory-leaks.js        # Leak patterns, detection, fixes
│   └── 03-avoid-blocking.js      # Chunking, worker threads, event loop lag
│
├── security/
│   ├── 01-jwt-auth.js            # JWT from scratch, refresh token rotation
│   ├── 02-owasp-security.js      # SQLi, XSS, CSRF, prototype pollution
│   └── 03-helmet-cors.js         # Security headers, CORS configuration
│
└── machine-coding/               # 90-120 min interview problems
    ├── 01-rate-limiter.js        # Sliding window + HTTP middleware
    ├── 02-lru-cache.js           # LRU + LFU in O(1)
    ├── 03-job-queue.js           # Priority queue + retry + DLQ
    ├── 04-pub-sub.js             # Wildcard pub/sub + history replay
    ├── 05-url-shortener.js       # Full service with analytics
    ├── 06-websocket-chat.js      # Rooms, DMs, presence, heartbeat
    ├── 07-middleware-pipeline.js # Express-like pipeline from scratch
    ├── 08-task-scheduler.js      # Cron-like scheduler with min-heap
    ├── 09-rest-api-with-auth.js  # JWT auth + RBAC full API
    └── 10-file-upload-service.js # Multipart, chunked, range download
```

## How to use

```bash
# Run any file directly
node core/01-event-loop.js
node machine-coding/02-lru-cache.js

# For server files, test with curl
node machine-coding/01-rate-limiter.js
# then: curl http://localhost:4001/api -H "X-User-ID: u1"
```

## Study Order

1. Start with `core/` — understand what's unique about Node.js
2. Do `async-patterns/` — async is everywhere in interviews
3. Read `architecture/` — SDE2/3 level design questions
4. Study `security/` — always asked for backend roles
5. Practice `machine-coding/` — one file per day, implement from memory
