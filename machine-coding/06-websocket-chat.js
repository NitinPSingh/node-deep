/**
 * MACHINE CODING: WebSocket Chat Server
 *
 * Features:
 * - Rooms / channels
 * - Private messages (DM)
 * - Online presence tracking
 * - Message history per room
 * - Heartbeat / ping-pong for dead connection detection
 *
 * Run: node 06-websocket-chat.js
 * Test with wscat: npx wscat -c ws://localhost:4006
 *   Send JSON: {"type":"join","room":"general","username":"Alice"}
 *              {"type":"message","room":"general","content":"Hello!"}
 *              {"type":"dm","to":"Bob","content":"Hey Bob"}
 *
 * Built using Node.js 'http' + raw WebSocket protocol (for learning)
 * In production use: ws package (npm install ws)
 */

const http = require('http');
const { EventEmitter } = require('events');
const crypto = require('crypto');

// ─────────────────────────────────────────────
// WEBSOCKET PROTOCOL IMPLEMENTATION
// (simplified — real implementation handled by 'ws' package)
// ─────────────────────────────────────────────

// We'll use the 'ws' package conceptually — shown as comments
// Below is the server architecture using Node's http + simulated WS

// ─────────────────────────────────────────────
// CHAT SERVER
// ─────────────────────────────────────────────
class ChatServer extends EventEmitter {
  constructor() {
    super();
    this.clients = new Map();     // socketId → { socket, username, rooms, lastPing }
    this.rooms = new Map();       // roomName → Set<socketId>
    this.history = new Map();     // roomName → [messages] (last 50)
    this.usernames = new Map();   // username → socketId
    this.MAX_HISTORY = 50;
    this.PING_INTERVAL = 30_000;  // 30s
    this.PING_TIMEOUT = 10_000;   // 10s to respond
  }

  // Called when a new WebSocket connection is established
  handleConnection(socketId, socket) {
    const client = {
      socketId,
      socket,
      username: null,
      rooms: new Set(),
      lastPing: Date.now(),
      pingTimer: null,
    };
    this.clients.set(socketId, client);
    this._startHeartbeat(client);

    // Send welcome message
    this._sendTo(socketId, { type: 'connected', socketId });
    console.log(`[Chat] client connected: ${socketId}`);
  }

  // Called when a message is received from a client
  handleMessage(socketId, rawMessage) {
    let msg;
    try {
      msg = JSON.parse(rawMessage);
    } catch {
      this._sendTo(socketId, { type: 'error', message: 'Invalid JSON' });
      return;
    }

    const client = this.clients.get(socketId);
    if (!client) return;

    switch (msg.type) {
      case 'auth':       return this._handleAuth(client, msg);
      case 'join':       return this._handleJoin(client, msg);
      case 'leave':      return this._handleLeave(client, msg);
      case 'message':    return this._handleMessage(client, msg);
      case 'dm':         return this._handleDM(client, msg);
      case 'history':    return this._handleHistory(client, msg);
      case 'pong':       return this._handlePong(client);
      case 'typing':     return this._handleTyping(client, msg);
      default:
        this._sendTo(socketId, { type: 'error', message: `Unknown message type: ${msg.type}` });
    }
  }

  // Called when a client disconnects
  handleDisconnect(socketId) {
    const client = this.clients.get(socketId);
    if (!client) return;

    clearInterval(client.pingTimer);

    // Leave all rooms and notify
    for (const room of client.rooms) {
      this._broadcastToRoom(room, {
        type: 'user:left',
        room,
        username: client.username,
      }, socketId);
      const roomClients = this.rooms.get(room);
      if (roomClients) roomClients.delete(socketId);
    }

    if (client.username) this.usernames.delete(client.username);
    this.clients.delete(socketId);
    console.log(`[Chat] client disconnected: ${client.username || socketId}`);
  }

  // ── HANDLERS ──────────────────────────────

  _handleAuth(client, { username }) {
    if (!username || typeof username !== 'string') {
      return this._sendTo(client.socketId, { type: 'error', message: 'Username required' });
    }
    if (this.usernames.has(username)) {
      return this._sendTo(client.socketId, { type: 'error', message: 'Username taken' });
    }

    client.username = username.trim();
    this.usernames.set(client.username, client.socketId);
    this._sendTo(client.socketId, { type: 'auth:success', username: client.username });
    console.log(`[Chat] ${client.socketId} → ${client.username}`);
  }

  _handleJoin(client, { room }) {
    if (!client.username) return this._sendTo(client.socketId, { type: 'error', message: 'Authenticate first' });
    if (!room) return;

    if (!this.rooms.has(room)) this.rooms.set(room, new Set());
    this.rooms.get(room).add(client.socketId);
    client.rooms.add(room);

    // Send recent history
    const history = this.history.get(room) || [];
    this._sendTo(client.socketId, { type: 'room:joined', room, history, onlineCount: this.rooms.get(room).size });

    // Notify others in room
    this._broadcastToRoom(room, { type: 'user:joined', room, username: client.username }, client.socketId);
    console.log(`[Chat] ${client.username} joined #${room}`);
  }

  _handleLeave(client, { room }) {
    client.rooms.delete(room);
    const roomClients = this.rooms.get(room);
    if (roomClients) {
      roomClients.delete(client.socketId);
      if (roomClients.size === 0) this.rooms.delete(room);
    }
    this._broadcastToRoom(room, { type: 'user:left', room, username: client.username }, client.socketId);
    this._sendTo(client.socketId, { type: 'room:left', room });
  }

  _handleMessage(client, { room, content }) {
    if (!client.rooms.has(room)) {
      return this._sendTo(client.socketId, { type: 'error', message: 'Not in this room' });
    }
    if (!content || content.trim().length === 0) return;

    const message = {
      id: crypto.randomBytes(8).toString('hex'),
      type: 'message',
      room,
      username: client.username,
      content: content.trim().slice(0, 2000), // limit message length
      timestamp: new Date().toISOString(),
    };

    // Store in history
    if (!this.history.has(room)) this.history.set(room, []);
    const msgs = this.history.get(room);
    msgs.push(message);
    if (msgs.length > this.MAX_HISTORY) msgs.shift();

    // Broadcast to all in room (including sender for confirmation)
    this._broadcastToRoom(room, message);
  }

  _handleDM(client, { to, content }) {
    if (!client.username) return;
    const targetId = this.usernames.get(to);
    if (!targetId) {
      return this._sendTo(client.socketId, { type: 'error', message: `User "${to}" not found` });
    }

    const dm = {
      type: 'dm',
      from: client.username,
      to,
      content: content.trim().slice(0, 2000),
      timestamp: new Date().toISOString(),
    };

    this._sendTo(targetId, dm);           // send to recipient
    this._sendTo(client.socketId, { ...dm, type: 'dm:sent' }); // echo to sender
  }

  _handleHistory(client, { room, limit = 20 }) {
    if (!client.rooms.has(room)) return;
    const msgs = (this.history.get(room) || []).slice(-limit);
    this._sendTo(client.socketId, { type: 'history', room, messages: msgs });
  }

  _handleTyping(client, { room, isTyping }) {
    if (!client.rooms.has(room)) return;
    this._broadcastToRoom(room, { type: 'typing', room, username: client.username, isTyping }, client.socketId);
  }

  _handlePong(client) {
    client.lastPing = Date.now();
  }

  // ── HEARTBEAT ─────────────────────────────
  _startHeartbeat(client) {
    client.pingTimer = setInterval(() => {
      // Check if last pong was recent enough
      if (Date.now() - client.lastPing > this.PING_INTERVAL + this.PING_TIMEOUT) {
        console.log(`[Chat] ${client.username || client.socketId} timed out — disconnecting`);
        this.handleDisconnect(client.socketId);
        return;
      }
      this._sendTo(client.socketId, { type: 'ping' });
    }, this.PING_INTERVAL).unref();
  }

  // ── HELPERS ───────────────────────────────
  _sendTo(socketId, data) {
    const client = this.clients.get(socketId);
    if (!client) return;
    try {
      // In real WS: client.socket.send(JSON.stringify(data))
      console.log(`  → [${client.username || socketId}]:`, JSON.stringify(data));
    } catch (err) {
      console.error(`[Chat] failed to send to ${socketId}:`, err.message);
    }
  }

  _broadcastToRoom(room, data, excludeSocketId = null) {
    const roomClients = this.rooms.get(room) || new Set();
    for (const socketId of roomClients) {
      if (socketId !== excludeSocketId) {
        this._sendTo(socketId, data);
      }
    }
  }

  // Stats
  stats() {
    return {
      connections: this.clients.size,
      rooms: [...this.rooms.entries()].map(([name, subs]) => ({ name, users: subs.size })),
      onlineUsers: [...this.usernames.keys()],
    };
  }
}

// ─────────────────────────────────────────────
// DEMO — simulate clients
// ─────────────────────────────────────────────
const chat = new ChatServer();

console.log('=== CHAT SERVER SIMULATION ===\n');

// Simulate 3 clients connecting
chat.handleConnection('s1', {}); // socket 1 (simulated)
chat.handleConnection('s2', {});
chat.handleConnection('s3', {});

console.log('\n--- Auth ---');
chat.handleMessage('s1', JSON.stringify({ type: 'auth', username: 'Alice' }));
chat.handleMessage('s2', JSON.stringify({ type: 'auth', username: 'Bob' }));
chat.handleMessage('s3', JSON.stringify({ type: 'auth', username: 'Carol' }));

console.log('\n--- Join rooms ---');
chat.handleMessage('s1', JSON.stringify({ type: 'join', room: 'general' }));
chat.handleMessage('s2', JSON.stringify({ type: 'join', room: 'general' }));
chat.handleMessage('s3', JSON.stringify({ type: 'join', room: 'general' }));

console.log('\n--- Send messages ---');
chat.handleMessage('s1', JSON.stringify({ type: 'message', room: 'general', content: 'Hello everyone!' }));
chat.handleMessage('s2', JSON.stringify({ type: 'message', room: 'general', content: 'Hi Alice!' }));

console.log('\n--- DM ---');
chat.handleMessage('s1', JSON.stringify({ type: 'dm', to: 'Bob', content: 'Hey Bob, private message!' }));

console.log('\n--- Stats ---');
console.log(chat.stats());

console.log('\n--- Disconnect ---');
chat.handleDisconnect('s2'); // Bob disconnects
console.log(chat.stats());

/**
 * PRODUCTION NOTES:
 *
 * Use 'ws' package:
 *   const WebSocket = require('ws');
 *   const wss = new WebSocket.Server({ server });
 *   wss.on('connection', (ws, req) => {
 *     ws.on('message', (data) => chat.handleMessage(id, data));
 *     ws.on('close', () => chat.handleDisconnect(id));
 *   });
 *
 * Scaling across multiple servers:
 *   Use Redis Pub/Sub to relay messages between server instances
 *   (socket.io-redis / @socket.io/redis-adapter does this)
 *
 * socket.io adds: auto-reconnect, rooms, namespaces, fallback to long-polling
 */
