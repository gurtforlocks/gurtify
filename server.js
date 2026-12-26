// Gurtify server: serves the app and passes "now playing" to the Discord desktop app.
// Run: node server.js          (this computer only)
//      node server.js --lan    (also reachable from your phone on the same Wi-Fi)
const http = require('http');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const LAN = process.argv.includes('--lan');
const ROOT = path.join(__dirname, 'docs');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

// ---------- Discord IPC ----------
let sock = null, readyFor = '', connecting = null, clearTimer;

function pipePaths() {
  const ids = [...Array(10).keys()];
  if (process.platform === 'win32') return ids.map(i => `\\\\?\\pipe\\discord-ipc-${i}`);
  const base = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || '/tmp';
  return ['', 'app/com.discordapp.Discord', 'snap.discord'].flatMap(d => ids.map(i => path.join(base, d, `discord-ipc-${i}`)));
}
function frame(op, data) {
  const body = Buffer.from(JSON.stringify(data));
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
const open = p => new Promise((ok, no) => {
  const s = net.createConnection(p);
  s.once('connect', () => ok(s));
  s.once('error', no);
});
async function connect(clientId) {
  if (sock && readyFor === clientId) return;
  sock?.destroy();
  sock = null;
  let s;
  for (const p of pipePaths()) { try { s = await open(p); break; } catch { /* try next */ } }
  if (!s) throw new Error('Discord desktop app not found. Is it open?');
  await new Promise((ok, no) => {
    let buf = Buffer.alloc(0);
    const fail = msg => { s.destroy(); no(new Error(msg)); };
    const timer = setTimeout(() => fail('Discord did not answer'), 5000);
    s.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 8 && buf.length >= 8 + buf.readInt32LE(4)) {
        const op = buf.readInt32LE(0), len = buf.readInt32LE(4);
        let msg = {};
        try { msg = JSON.parse(buf.subarray(8, 8 + len)); } catch { /* ignore */ }
        buf = buf.subarray(8 + len);
        if (op === 3) s.write(frame(4, msg));
        else if (op === 2) { clearTimeout(timer); fail(msg.message || 'Discord rejected the Application ID'); }
        else if (msg.evt === 'READY') { clearTimeout(timer); ok(); }
        else if (msg.evt === 'ERROR') console.error('Discord:', msg.data?.message);
      }
    });
    s.on('error', () => {});
    s.on('close', () => { clearTimeout(timer); if (sock === s) sock = null; no(new Error('Discord closed the connection. Check the Application ID.')); });
    s.write(frame(0, { v: 1, client_id: clientId }));
  });
  sock = s;
  readyFor = clientId;
}
function send(activity) {
  sock?.write(frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: crypto.randomUUID() }));
}

const text = (v, fallback) => {
  const s = String(v || '').trim().slice(0, 128);
  return s.length >= 2 ? s : s ? s + ' ' + '\u200b' : fallback;
};
function buildActivity(b) {
  const position = Math.max(0, Number(b.position) || 0);
  const duration = Number(b.duration) || 0;
  const start = Math.round(Date.now() - position * 1000);
  const artist = text(b.artist, 'Unknown artist');
  const minutes = Number.isFinite(b.minutes) ? ` · ${b.minutes} min today` : '';
  const a = {
    type: [0, 2, 3, 5].includes(b.type) ? b.type : 2,
    name: text(b.name, 'Gurtify'),
    status_display_type: 0,
    details: text(b.title, 'Unknown song'),
    state: artist.slice(0, 128 - minutes.length) + minutes,
    timestamps: duration > 0 ? { start, end: Math.round(start + duration * 1000) } : { start }
  };
  if (typeof b.art === 'string' && b.art.startsWith('https://') && b.art.length <= 256) {
    a.assets = { large_image: b.art, large_text: text(b.album || b.title, 'Gurtify') };
  }
  return a;
}
async function setPresence(b) {
  clearTimeout(clearTimer);
  if (b.clear) return send(null);
  if (!/^\d{15,22}$/.test(b.clientId)) throw new Error('Application ID should be a long number');
  connecting = (connecting || Promise.resolve()).catch(() => {}).then(() => connect(b.clientId));
  await connecting;
  send(buildActivity(b));
  // if the phone or tab disappears, don't leave a stale status up
  const left = Math.max(0, (Number(b.duration) || 0) - (Number(b.position) || 0));
  clearTimer = setTimeout(() => send(null), (left + 90) * 1000);
}

// ---------- web server ----------
// only answer to local names/addresses, so other websites can't reach this server
const localHost = h => /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/.test(h || '');

const server = http.createServer((req, res) => {
  const reply = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-cache' }); res.end(body); };
  if (!localHost(req.headers.host)) return reply(403, '{}');
  const { pathname } = new URL(req.url, 'http://x');

  if (req.method === 'POST' && pathname === '/api/presence') {
    const origin = req.headers.origin;
    if ((origin && origin !== `http://${req.headers.host}`) || !String(req.headers['content-type']).startsWith('application/json')) return reply(403, '{}');
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e4) req.destroy(); });
    req.on('end', async () => {
      try { await setPresence(JSON.parse(data)); reply(200, JSON.stringify({ ok: true })); }
      catch (e) { reply(200, JSON.stringify({ ok: false, error: e.message })); }
    });
    return;
  }

  const file = path.join(ROOT, pathname === '/' ? 'index.html' : pathname);
  if (!file.startsWith(ROOT + path.sep)) return reply(403, '{}');
  fs.readFile(file, (err, body) => err ? reply(404, 'Not found', 'text/plain') : reply(200, body, TYPES[path.extname(file)] || 'application/octet-stream'));
});

server.listen(PORT, LAN ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`Gurtify is running: http://127.0.0.1:${PORT}`);
  if (LAN) Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal)
    .forEach(i => console.log(`On your phone:     http://${i.address}:${PORT}`));
});
