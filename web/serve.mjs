import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { budgetCheck, limitsFrom, memoryStore } from '../_worker.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const port = Number(process.env.PORT || 8080);
// The same counters the deployed worker keeps, in memory instead of a colo cache.
const budget = memoryStore();

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);

  // Speech input. Only this route touches the network, and only when a key is set.
  if (req.method === 'POST' && url === '/api/transcribe') {
    if (!process.env.SARVAM_API_KEY) {
      res.writeHead(501, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Speech input needs SARVAM_API_KEY. Everything else works without it.' }));
      return;
    }
    try {
      const audio = await readBody(req);
      const { transcribe } = await import('../adapters/sarvam/stt.js');
      const out = await transcribe(audio, { language: process.env.CHHUTTA_LANG || 'hi-IN', filename: 'messages.webm' });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: String(err.message || err) }));
    }
    return;
  }

  // Reading a message out loud, behind the same per-source rate limit and
  // daily budget the deployed worker applies.
  if (req.method === 'POST' && url === '/api/read') {
    let text = '';
    try {
      text = String((JSON.parse((await readBody(req)).toString('utf8') || '{}').text) || '').trim();
    } catch {
      text = '';
    }
    if (!text) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Send the message you want read out.' }));
      return;
    }
    const verdict = await budgetCheck({
      store: budget,
      source: req.socket.remoteAddress || 'local',
      kind: 'read',
      chars: text.length,
      limits: limitsFrom(process.env),
    });
    if (!verdict.allowed) {
      res.writeHead(verdict.status, { 'content-type': 'application/json', 'retry-after': String(verdict.retryAfter) });
      res.end(JSON.stringify({ error: verdict.message, retry_after: verdict.retryAfter }));
      return;
    }
    res.writeHead(process.env.SARVAM_API_KEY ? 501 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Reading out loud runs on the deployed worker. Locally, everything else still works.' }));
    return;
  }

  const file = path.join(root, url === '/' ? 'index.html' : url);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
});

server.listen(port, () => console.log('chhutta on http://127.0.0.1:' + port));
