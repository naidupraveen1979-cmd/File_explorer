// Classroom room server: serves the client and relays notes, chat and files between students in a room.
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const app = express();
app.use(express.static(path.join(__dirname, '../client')));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, maxPayload: 20 * 1024 * 1024 });

/** code -> { clients: Set<ws>, notes: [], chat: [] } */
const rooms = new Map();
const cap = (arr, n) => { while (arr.length > n) arr.shift(); };

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function broadcast(room, msg, except) {
  for (const c of room.clients) if (c !== except) send(c, msg);
}
function members(room) { return [...room.clients].map(c => c.userName); }

wss.on('connection', ws => {
  ws.room = null;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.t === 'join') {
      const code = String(m.room || '').trim().toLowerCase().slice(0, 40);
      if (!code) return send(ws, { t: 'error', message: 'Enter a room code.' });
      if (!rooms.has(code)) rooms.set(code, { clients: new Set(), notes: [], chat: [] });
      const room = rooms.get(code);
      ws.room = room; ws.roomCode = code;
      ws.userName = String(m.name || 'Student').slice(0, 30);
      room.clients.add(ws);
      send(ws, { t: 'joined', room: code, notes: room.notes, chat: room.chat, members: members(room) });
      broadcast(room, { t: 'members', members: members(room) }, null);
      return;
    }
    if (!ws.room) return;
    const room = ws.room;
    const author = ws.userName;

    if (m.t === 'note' && m.note) {
      const note = { ...m.note, author, shared: true };
      room.notes.push(note); cap(room.notes, 500);
      broadcast(room, { t: 'note', note }, ws);
    } else if (m.t === 'chat' && m.text) {
      const msg = { author, text: String(m.text).slice(0, 1000), ts: Date.now() };
      room.chat.push(msg); cap(room.chat, 200);
      broadcast(room, { t: 'chat', msg }, null);
    } else if (m.t === 'file' && m.data) {
      // Files are relayed only, never stored on the server.
      broadcast(room, { t: 'file', author, name: m.name, mime: m.mime, data: m.data }, ws);
    }
  });
  ws.on('close', () => {
    const room = ws.room; if (!room) return;
    room.clients.delete(ws);
    if (room.clients.size === 0) setTimeout(() => {
      const r = rooms.get(ws.roomCode); if (r && r.clients.size === 0) rooms.delete(ws.roomCode);
    }, 30 * 60 * 1000);
    else broadcast(room, { t: 'members', members: members(room) }, null);
  });
});

server.listen(PORT, () => console.log(`Smart Student Workspace running at http://localhost:${PORT}`));
