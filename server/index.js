#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { DeckClient } from './deck.js';
import * as steam from './steam.js';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const DECK = opt('--deck', process.env.DECK_HOST || 'steamdeck.local:8081');
const PORT = Number(opt('--port', process.env.PORT || 3210));
// Live input needs SSH to the Deck (key-based). Defaults: same host as --deck, user "deck", key ~/.ssh/deck_ed25519.
const SSH_USER_HOST = opt('--ssh', process.env.DECK_SSH || `deck@${DECK.split(':')[0]}`);
const SSH_KEY = opt('--ssh-key', process.env.DECK_SSH_KEY || path.join(os.homedir(), '.ssh', 'deck_ed25519'));
const READER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'deck', 'inputstream.py');
const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');

const deck = new DeckClient(DECK, { helpers: [steam.steamInput] });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve, reject) => {
  let data = '';
  req.on('data', (c) => { data += c; if (data.length > 2e6) reject(new Error('Body too large')); });
  req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
});
const num = (v, name) => { const n = Number(v); if (!Number.isFinite(n)) throw new Error(`Missing or invalid ${name}`); return n; };

// One request to the Deck at a time keeps Steam's editing state consistent.
let queue = Promise.resolve();
const serialise = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

const routes = {
  'GET /api/status': async () => {
    const live = fs.existsSync(SSH_KEY);
    try { const s = await deck.call(steam.getStatus); return { ...s, deck: DECK, live, ssh: SSH_USER_HOST }; }
    catch (e) { return { ok: false, deck: DECK, live, ssh: SSH_USER_HOST, error: e.message }; }
  },
  'GET /api/apps': () => deck.call(steam.listApps),
  'GET /api/tables': () => deck.call(steam.getTables),
  'GET /api/config': (q) => deck.call(steam.getConfig, num(q.get('appid'), 'appid'), num(q.get('controller'), 'controller')),
  'GET /api/configs': (q) => deck.call(steam.listConfigs, num(q.get('appid'), 'appid'), num(q.get('controller'), 'controller')),
  'POST /api/mutate': async (q, body) => {
    await deck.call(steam.mutate, num(body.appid, 'appid'), num(body.controller, 'controller'), String(body.method), body.msg || {});
    return deck.call(steam.getConfig, num(body.appid, 'appid'), num(body.controller, 'controller'));
  },
  'POST /api/apply': async (q, body) => {
    await deck.call(steam.applyConfig, num(body.appid, 'appid'), num(body.controller, 'controller'), String(body.url || ''));
    return deck.call(steam.getConfig, num(body.appid, 'appid'), num(body.controller, 'controller'));
  },
};

// Server-sent events: controller state read on the Deck over SSH, one JSON object per event.
function streamInput(req, res) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
  if (!fs.existsSync(SSH_KEY)) { send({ error: `No SSH key at ${SSH_KEY}. See README for live input setup.` }); res.end(); return; }
  const ssh = spawn('ssh', ['-i', SSH_KEY, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'StrictHostKeyChecking=accept-new', SSH_USER_HOST, 'python3 -'], { stdio: ['pipe', 'pipe', 'pipe'] });
  fs.createReadStream(READER).pipe(ssh.stdin);
  let buf = '';
  ssh.stdout.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line) res.write(`data: ${line}\n\n`);
    }
  });
  let err = '';
  ssh.stderr.on('data', (d) => { err += d.toString(); });
  ssh.on('close', (code) => { if (code) send({ error: `Live input stopped: ${err.trim().split('\n').pop() || 'ssh exited ' + code}` }); res.end(); });
  req.on('close', () => ssh.kill());
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const key = `${req.method} ${url.pathname}`;
  if (key === 'GET /api/input') return streamInput(req, res);
  if (routes[key]) {
    try {
      const body = req.method === 'POST' ? await readBody(req) : null;
      const out = await serialise(() => routes[key](url.searchParams, body));
      json(res, 200, out);
    } catch (e) {
      json(res, 500, { error: e.message });
    }
    return;
  }
  if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'No such endpoint' });
  // static files
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  file = path.normalize(file).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(WEB, file);
  if (!full.startsWith(WEB) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404); res.end('Not found'); return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(full).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`deckbind  ->  http://localhost:${PORT}`);
  console.log(`Deck debug port: ${DECK}  (change with --deck host:port)`);
});
