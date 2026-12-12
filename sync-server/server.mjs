import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const PORT = Number(process.env.PORT || 3000);
const DB_PATH = process.env.DB_PATH || '/data/sync.db';
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES || 32_768);
const VAULT_TTL_DAYS = Number(process.env.VAULT_TTL_DAYS ?? 365);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://imivi.github.io')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

mkdirSync(dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS vaults (
    storage_id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_vaults_updated_at ON vaults (updated_at);
`);

const getStmt = db.prepare('SELECT payload FROM vaults WHERE storage_id = ?');
const touchStmt = db.prepare('UPDATE vaults SET updated_at = ? WHERE storage_id = ?');
const upsertStmt = db.prepare(`
  INSERT INTO vaults (storage_id, payload, updated_at)
  VALUES (?, ?, ?)
  ON CONFLICT(storage_id) DO UPDATE SET
    payload = excluded.payload,
    updated_at = excluded.updated_at
`);
const pruneStmt = db.prepare('DELETE FROM vaults WHERE updated_at < ?');

function pruneExpiredVaults() {
  if (!Number.isFinite(VAULT_TTL_DAYS) || VAULT_TTL_DAYS <= 0) return;
  const cutoff = Date.now() - VAULT_TTL_DAYS * 24 * 60 * 60 * 1000;
  const result = pruneStmt.run(cutoff);
  if (result.changes > 0) {
    console.log(`Pruned ${result.changes} expired vault(s)`);
  }
}

pruneExpiredVaults();
const pruneInterval = setInterval(pruneExpiredVaults, 24 * 60 * 60 * 1000);
pruneInterval.unref();

function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.includes('*')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else if (ALLOWED_ORIGINS.length === 1) {
    res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGINS[0]);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

const server = http.createServer(async (req, res) => {
  try {
    setCorsHeaders(req, res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    const pathname = new URL(req.url || '/', 'http://localhost').pathname;

    if (req.method === 'GET' && pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('ok');
    }

    const storageId = pathname.slice(1);
    if (!/^[a-f0-9]{64}$/.test(storageId)) {
      res.writeHead(400);
      return res.end('Invalid storage ID');
    }

    if (req.method === 'GET') {
      const row = getStmt.get(storageId);
      if (!row) {
        res.writeHead(404);
        return res.end('Not found');
      }
      touchStmt.run(Date.now(), storageId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(row.payload);
    }

    if (req.method === 'PUT') {
      const chunks = [];
      let totalBytes = 0;

      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > MAX_BODY_BYTES) {
          res.writeHead(413);
          return res.end('Payload too large');
        }
        chunks.push(buf);
      }

      const body = Buffer.concat(chunks).toString('utf8');
      try {
        JSON.parse(body);
      } catch {
        res.writeHead(400);
        return res.end('Invalid JSON');
      }

      upsertStmt.run(storageId, body, Date.now());
      res.writeHead(200);
      return res.end('OK');
    }

    res.writeHead(405);
    res.end();
  } catch (err) {
    console.error('Request error:', err);
    if (!res.headersSent) {
      res.writeHead(500);
      res.end('Internal server error');
    } else {
      res.end();
    }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Sync server listening on http://0.0.0.0:${PORT} (db: ${DB_PATH})`);
});

function shutdown() {
  clearInterval(pruneInterval);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
