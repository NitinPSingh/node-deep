/**
 * TOPIC: Event-Driven Architecture
 *
 * Patterns:
 *  1. EventEmitter (in-process pub/sub)
 *  2. Message Queue pattern (simulated)
 *  3. Outbox pattern (reliable event publishing)
 *  4. Event sourcing basics
 *  5. Dead Letter Queue (DLQ) handling
 */

const { EventEmitter } = require('events');

// ─────────────────────────────────────────────
// 1. IN-PROCESS EVENT BUS (pub/sub)
// ─────────────────────────────────────────────
class EventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(50);
    this._history = []; // for debugging
  }

  publish(event, payload) {
    const envelope = {
      event,
      payload,
      timestamp: new Date().toISOString(),
      id: Math.random().toString(36).slice(2),
    };
    this._history.push(envelope);
    console.log(`[EventBus] publishing: ${event}`, payload);
    this.emit(event, envelope);
  }

  subscribe(event, handler) {
    this.on(event, handler);
    return () => this.off(event, handler); // returns unsubscribe function
  }
}

const bus = new EventBus();

// Subscribers (different services listening to the same event)
const unsubOrder = bus.subscribe('order.created', async ({ payload, id }) => {
  console.log(`  [OrderService] processing order ${payload.orderId} (event: ${id})`);
  await delay(20);
  bus.publish('order.processed', { orderId: payload.orderId, status: 'confirmed' });
});

bus.subscribe('order.created', ({ payload }) => {
  console.log(`  [EmailService] sending confirmation for order ${payload.orderId}`);
});

bus.subscribe('order.created', ({ payload }) => {
  console.log(`  [InventoryService] reserving items for order ${payload.orderId}`);
});

bus.subscribe('order.processed', ({ payload }) => {
  console.log(`  [NotificationService] order ${payload.orderId} is ${payload.status}`);
});

// ─────────────────────────────────────────────
// 2. MESSAGE QUEUE — async, reliable, buffered
// ─────────────────────────────────────────────
class MessageQueue {
  constructor(name) {
    this.name = name;
    this.queue = [];
    this.consumers = [];
    this.processing = false;
    this.dlq = []; // dead letter queue
  }

  // Publish (enqueue)
  async publish(message) {
    const envelope = {
      id: Math.random().toString(36).slice(2),
      payload: message,
      attempts: 0,
      enqueuedAt: Date.now(),
    };
    this.queue.push(envelope);
    console.log(`[Queue:${this.name}] enqueued message ${envelope.id}`);
    this._processNext(); // trigger processing
  }

  // Subscribe (register consumer)
  subscribe(handler) {
    this.consumers.push(handler);
  }

  async _processNext() {
    if (this.processing || this.queue.length === 0 || this.consumers.length === 0) return;
    this.processing = true;

    const message = this.queue.shift();
    const handler = this.consumers[0]; // simple: use first consumer (round-robin in real impl)

    message.attempts++;
    try {
      await handler(message.payload);
      console.log(`[Queue:${this.name}] message ${message.id} processed`);
    } catch (err) {
      console.error(`[Queue:${this.name}] message ${message.id} failed: ${err.message}`);
      if (message.attempts < 3) {
        // Retry with exponential backoff
        const backoff = message.attempts * 200;
        console.log(`[Queue:${this.name}] retrying in ${backoff}ms (attempt ${message.attempts}/3)`);
        setTimeout(() => {
          this.queue.unshift(message); // put back at front
          this.processing = false;
          this._processNext();
        }, backoff);
        return;
      } else {
        // Move to Dead Letter Queue
        console.log(`[Queue:${this.name}] max retries exceeded — moving to DLQ`);
        this.dlq.push({ ...message, failedAt: Date.now(), error: err.message });
      }
    }

    this.processing = false;
    if (this.queue.length > 0) this._processNext(); // process next
  }

  getDLQ() { return this.dlq; }
}

// ─────────────────────────────────────────────
// 3. OUTBOX PATTERN — reliable event publishing
// ─────────────────────────────────────────────
// Problem: write to DB + publish event = two operations, not atomic
// If app crashes after DB write but before publish → event lost
// Solution: write event to outbox table IN SAME DB TRANSACTION
//           then a background process publishes from outbox

class OutboxProcessor {
  constructor(queue) {
    this.outbox = []; // in real app: DB table
    this.queue = queue;
    this._startPolling();
  }

  // Called within DB transaction — atomically save + schedule event
  saveToOutbox(event, payload) {
    this.outbox.push({
      id: Math.random().toString(36).slice(2),
      event,
      payload,
      published: false,
      createdAt: Date.now(),
    });
    console.log(`[Outbox] event saved: ${event}`);
  }

  // Background poller — publishes unpublished events
  _startPolling() {
    setInterval(() => {
      const unpublished = this.outbox.filter(e => !e.published);
      for (const entry of unpublished) {
        this.queue.publish({ event: entry.event, payload: entry.payload });
        entry.published = true;
        entry.publishedAt = Date.now();
        console.log(`[Outbox] published event: ${entry.event}`);
      }
    }, 500);
  }
}

// ─────────────────────────────────────────────
// 4. EVENT SOURCING — state from event log
// ─────────────────────────────────────────────
class EventStore {
  constructor() {
    this.events = []; // append-only log
  }

  append(aggregateId, eventType, payload) {
    const event = {
      id: Math.random().toString(36).slice(2),
      aggregateId,
      type: eventType,
      payload,
      version: this.events.filter(e => e.aggregateId === aggregateId).length + 1,
      timestamp: Date.now(),
    };
    this.events.push(event);
    return event;
  }

  getEvents(aggregateId) {
    return this.events.filter(e => e.aggregateId === aggregateId);
  }

  // Rebuild current state by replaying events
  rebuild(aggregateId, reducer, initialState = {}) {
    const events = this.getEvents(aggregateId);
    return events.reduce(reducer, initialState);
  }
}

// Example: Order aggregate rebuilt from events
const eventStore = new EventStore();

// Order lifecycle events:
eventStore.append('order-1', 'OrderCreated',  { userId: 'u1', items: ['item-a'] });
eventStore.append('order-1', 'ItemAdded',     { item: 'item-b' });
eventStore.append('order-1', 'OrderConfirmed',{ confirmedAt: Date.now() });
eventStore.append('order-1', 'OrderShipped',  { trackingId: 'TRK123' });

// Reducer to rebuild order state
const orderReducer = (state, event) => {
  switch (event.type) {
    case 'OrderCreated':   return { ...state, ...event.payload, status: 'created', items: event.payload.items };
    case 'ItemAdded':      return { ...state, items: [...(state.items || []), event.payload.item] };
    case 'OrderConfirmed': return { ...state, status: 'confirmed' };
    case 'OrderShipped':   return { ...state, status: 'shipped', trackingId: event.payload.trackingId };
    default: return state;
  }
};

// ─────────────────────────────────────────────
// DEMO RUNNER
// ─────────────────────────────────────────────
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  console.log('=== IN-PROCESS EVENT BUS ===');
  bus.publish('order.created', { orderId: 'ORD-001', userId: 'u1' });
  await delay(100);

  console.log('\n=== MESSAGE QUEUE WITH RETRY ===');
  const mq = new MessageQueue('orders');
  let callCount = 0;
  mq.subscribe(async (msg) => {
    callCount++;
    if (callCount < 3) throw new Error('transient error'); // fail first 2 times
    console.log('  [consumer] success after retries:', msg);
  });
  await mq.publish({ orderId: 'ORD-002' });
  await delay(1500); // wait for retries

  console.log('\n=== EVENT SOURCING ===');
  const currentState = eventStore.rebuild('order-1', orderReducer);
  console.log('Rebuilt order state:', currentState);
  console.log('Full event log:', eventStore.getEvents('order-1').map(e => e.type));
})();
