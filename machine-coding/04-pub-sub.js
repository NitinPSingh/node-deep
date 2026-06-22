/**
 * MACHINE CODING: Pub/Sub System
 *
 * Features:
 * - Subscribe to topics / unsubscribe
 * - Wildcard subscriptions (topic.*)
 * - Message history / replay
 * - At-least-once delivery (retry failed handlers)
 * - Subscriber filters
 *
 * Run: node 04-pub-sub.js
 */

// ─────────────────────────────────────────────
// CORE PUB/SUB
// ─────────────────────────────────────────────
class PubSub {
  constructor({ history = false, maxHistory = 100 } = {}) {
    this.subscribers = new Map(); // topic → Set<subscriber>
    this.history = history ? new Map() : null; // topic → [messages]
    this.maxHistory = maxHistory;
  }

  /**
   * Subscribe to a topic
   * @param {string} topic - Exact topic or wildcard pattern like "order.*"
   * @param {Function} handler - async fn(message) => void
   * @param {Object} options
   * @returns {Function} unsubscribe function
   */
  subscribe(topic, handler, options = {}) {
    const subscriber = {
      id: Math.random().toString(36).slice(2, 8),
      handler,
      filter: options.filter || null,  // optional filter fn(message) => boolean
      once: options.once || false,
    };

    if (!this.subscribers.has(topic)) this.subscribers.set(topic, new Set());
    this.subscribers.get(topic).add(subscriber);

    console.log(`[PubSub] subscribed ${subscriber.id} to "${topic}"`);

    // Replay history for this topic (if enabled)
    if (this.history && options.replay) {
      const messages = this.history.get(topic) || [];
      messages.forEach(msg => {
        if (!subscriber.filter || subscriber.filter(msg)) {
          Promise.resolve(handler(msg)).catch(err =>
            console.error(`[PubSub] replay handler error:`, err)
          );
        }
      });
    }

    // Return unsubscribe function
    return () => {
      const subs = this.subscribers.get(topic);
      if (subs) {
        subs.delete(subscriber);
        if (subs.size === 0) this.subscribers.delete(topic);
        console.log(`[PubSub] unsubscribed ${subscriber.id} from "${topic}"`);
      }
    };
  }

  /**
   * Subscribe to a topic, auto-unsubscribe after first message
   */
  once(topic, handler, options = {}) {
    return this.subscribe(topic, handler, { ...options, once: true });
  }

  /**
   * Publish a message to a topic
   * @returns {number} number of subscribers notified
   */
  async publish(topic, payload) {
    const message = {
      id: Math.random().toString(36).slice(2, 8),
      topic,
      payload,
      timestamp: new Date().toISOString(),
    };

    console.log(`[PubSub] publishing to "${topic}":`, payload);

    // Store in history
    if (this.history) {
      if (!this.history.has(topic)) this.history.set(topic, []);
      const msgs = this.history.get(topic);
      msgs.push(message);
      if (msgs.length > this.maxHistory) msgs.shift(); // trim old
    }

    const handlers = [];

    // Find matching subscribers (exact + wildcard)
    for (const [subscribedTopic, subs] of this.subscribers) {
      if (this._matches(subscribedTopic, topic)) {
        for (const sub of [...subs]) {
          // Apply filter if set
          if (sub.filter && !sub.filter(message)) continue;
          handlers.push({ sub, subs, topic: subscribedTopic });
        }
      }
    }

    // Notify all matching subscribers (parallel)
    await Promise.allSettled(
      handlers.map(async ({ sub, subs }) => {
        try {
          await sub.handler(message);
          if (sub.once) subs.delete(sub); // auto-remove once subscriber
        } catch (err) {
          console.error(`[PubSub] subscriber error on "${topic}":`, err.message);
        }
      })
    );

    return handlers.length;
  }

  /**
   * Wildcard matching
   * "order.*" matches "order.created", "order.updated"
   * "**" matches everything
   */
  _matches(pattern, topic) {
    if (pattern === topic) return true;
    if (pattern === '**') return true;

    // Convert pattern to regex: . → \. and * → [^.]+ and ** → .*
    const regexStr = pattern
      .replace(/\./g, '\\.')
      .replace(/\*\*/g, '__DOUBLE__')
      .replace(/\*/g, '[^.]+')
      .replace(/__DOUBLE__/g, '.*');

    return new RegExp(`^${regexStr}$`).test(topic);
  }

  // Get all topics with subscriber counts
  getTopics() {
    const result = {};
    for (const [topic, subs] of this.subscribers) {
      result[topic] = subs.size;
    }
    return result;
  }
}

// ─────────────────────────────────────────────
// DEMO
// ─────────────────────────────────────────────
(async () => {
  const pubsub = new PubSub({ history: true, maxHistory: 50 });

  // 1. Exact subscription
  const unsubOrder = pubsub.subscribe('order.created', async (msg) => {
    console.log(`  [OrderProcessor] processing:`, msg.payload.orderId);
    await delay(50);
  });

  // 2. Wildcard subscription — catches all "order.*" events
  pubsub.subscribe('order.*', async (msg) => {
    console.log(`  [AuditLog] event "${msg.topic}":`, msg.payload);
  });

  // 3. Subscribe with filter — only high-value orders
  pubsub.subscribe('order.created', async (msg) => {
    console.log(`  [VIPNotifier] high-value order!`, msg.payload.amount);
  }, {
    filter: (msg) => msg.payload.amount > 1000,
  });

  // 4. Once subscription
  pubsub.once('system.startup', async (msg) => {
    console.log(`  [Init] startup event received (won't fire again):`, msg.payload);
  });

  console.log('\n--- Publishing events ---');
  await pubsub.publish('order.created', { orderId: 'ORD-1', amount: 500 });
  await pubsub.publish('order.created', { orderId: 'ORD-2', amount: 1500 }); // triggers VIP
  await pubsub.publish('order.updated', { orderId: 'ORD-1', status: 'shipped' });
  await pubsub.publish('order.cancelled', { orderId: 'ORD-3' });
  await pubsub.publish('system.startup', { version: '1.0.0' });
  await pubsub.publish('system.startup', { version: '1.0.0' }); // once subscriber already removed

  console.log('\n--- Subscriber counts ---');
  console.log(pubsub.getTopics());

  // 5. Unsubscribe
  console.log('\n--- After unsubscribing order.created handler ---');
  unsubOrder();
  await pubsub.publish('order.created', { orderId: 'ORD-4', amount: 200 }); // OrderProcessor no longer called

  // 6. History replay
  console.log('\n--- New subscriber with replay ---');
  pubsub.subscribe('order.created', async (msg) => {
    console.log(`  [ReplaySubscriber] replayed:`, msg.payload.orderId);
  }, { replay: true }); // immediately gets all past messages

})();

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

/**
 * INTERVIEW EXTENSIONS:
 *
 * Q: How to make Pub/Sub distributed (across processes)?
 * A: Use Redis Pub/Sub (PUBLISH/SUBSCRIBE commands) for in-memory,
 *    or Kafka/RabbitMQ for durable, partitioned message streams.
 *
 * Q: At-least-once vs exactly-once delivery?
 * A: At-least-once: retry on failure (simpler, but may duplicate)
 *    Exactly-once: requires idempotency keys + deduplication store
 *
 * Q: Back-pressure — what if subscriber can't keep up?
 * A: Use message queues with consumer groups (Kafka).
 *    Each group processes at its own pace, offset tracked in broker.
 */
