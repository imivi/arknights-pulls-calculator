import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const MAX_TICKET_BODY_CHARS = 2000;
const MAX_TICKETS_PER_USER = 20;
const MAX_MESSAGES_PER_TICKET = 50;

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function isAdminAuthorized(req, adminToken) {
  if (!adminToken) return false;
  const auth = req.headers.authorization;
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return false;
  const provided = Buffer.from(auth.slice('Bearer '.length), 'utf8');
  const expected = Buffer.from(adminToken, 'utf8');
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

async function readJsonBody(req, maxBodyBytes) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBodyBytes) {
      const err = new Error('Payload too large');
      err.status = 413;
      throw err;
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON');
    err.status = 400;
    throw err;
  }
}

function notifyWebhook(url, text) {
  if (!url) return;
  const isDiscord =
    url.includes('discord.com/api/webhooks') || url.includes('discordapp.com/api/webhooks');
  const init = isDiscord
    ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: text }),
      }
    : {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: text,
      };

  fetch(url, init).catch((err) => {
    console.error('Webhook notification failed:', err);
  });
}

function parseUserToken(req) {
  const token = req.headers['x-feedback-token'];
  if (typeof token !== 'string' || !/^[a-f0-9]{32,128}$/i.test(token)) {
    return null;
  }
  return hashToken(token.toLowerCase());
}

function validateBodyText(body) {
  if (typeof body !== 'string') return null;
  const trimmed = body.trim();
  if (!trimmed || trimmed.length > MAX_TICKET_BODY_CHARS) return null;
  return trimmed;
}

export function createSyncServer(options = {}) {
  const port = Number(options.port ?? (process.env.PORT || 3000));
  const dbPath = options.dbPath ?? (process.env.DB_PATH || '/data/sync.db');
  const maxBodyBytes = Number(options.maxBodyBytes ?? (process.env.MAX_BODY_BYTES || 32_768));
  const vaultTtlDays = Number(options.vaultTtlDays ?? (process.env.VAULT_TTL_DAYS ?? 365));
  const allowedOriginsRaw =
    options.allowedOrigins ?? (process.env.ALLOWED_ORIGINS || 'https://imivi.github.io');
  const allowedOrigins = allowedOriginsRaw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const adminToken = options.adminToken ?? (process.env.ADMIN_TOKEN || '');
  const feedbackWebhookUrl =
    options.feedbackWebhookUrl ?? (process.env.FEEDBACK_WEBHOOK_URL || '');

  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS vaults (
      storage_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_vaults_updated_at ON vaults (updated_at);

    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY,
      user_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tickets_user_hash ON tickets (user_hash, updated_at DESC);

    CREATE TABLE IF NOT EXISTS ticket_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      author TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_ticket ON ticket_messages (ticket_id, created_at ASC);
  `);

  const getVaultStmt = db.prepare('SELECT payload FROM vaults WHERE storage_id = ?');
  const touchVaultStmt = db.prepare('UPDATE vaults SET updated_at = ? WHERE storage_id = ?');
  const upsertVaultStmt = db.prepare(`
    INSERT INTO vaults (storage_id, payload, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(storage_id) DO UPDATE SET
      payload = excluded.payload,
      updated_at = excluded.updated_at
  `);
  const pruneVaultStmt = db.prepare('DELETE FROM vaults WHERE updated_at < ?');

  const countUserTicketsStmt = db.prepare('SELECT COUNT(*) AS cnt FROM tickets WHERE user_hash = ?');
  const listUserTicketsStmt = db.prepare(`
    SELECT
      t.id,
      t.created_at,
      t.updated_at,
      substr((SELECT body FROM ticket_messages m WHERE m.ticket_id = t.id ORDER BY m.created_at ASC, m.id ASC LIMIT 1), 1, 120) AS preview,
      (SELECT COUNT(*) FROM ticket_messages m WHERE m.ticket_id = t.id) AS message_count,
      (SELECT author FROM ticket_messages m WHERE m.ticket_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_author
    FROM tickets t
    WHERE t.user_hash = ?
    ORDER BY t.updated_at DESC
  `);
  const getTicketStmt = db.prepare(
    'SELECT id, user_hash, created_at, updated_at FROM tickets WHERE id = ?'
  );
  const insertTicketStmt = db.prepare(
    'INSERT INTO tickets (id, user_hash, created_at, updated_at) VALUES (?, ?, ?, ?)'
  );
  const touchTicketStmt = db.prepare('UPDATE tickets SET updated_at = ? WHERE id = ?');
  const deleteTicketStmt = db.prepare('DELETE FROM tickets WHERE id = ?');
  const countTicketMessagesStmt = db.prepare(
    'SELECT COUNT(*) AS cnt FROM ticket_messages WHERE ticket_id = ?'
  );
  const listTicketMessagesStmt = db.prepare(
    'SELECT id, author, body, created_at FROM ticket_messages WHERE ticket_id = ? ORDER BY created_at ASC, id ASC'
  );
  const insertMessageStmt = db.prepare(
    'INSERT INTO ticket_messages (ticket_id, author, body, created_at) VALUES (?, ?, ?, ?)'
  );
  const listAdminTicketsStmt = db.prepare(`
    SELECT
      t.id,
      substr(t.user_hash, 1, 6) AS user_alias,
      t.created_at,
      t.updated_at,
      substr((SELECT body FROM ticket_messages m WHERE m.ticket_id = t.id ORDER BY m.created_at ASC, m.id ASC LIMIT 1), 1, 120) AS preview,
      (SELECT COUNT(*) FROM ticket_messages m WHERE m.ticket_id = t.id) AS message_count,
      (SELECT author FROM ticket_messages m WHERE m.ticket_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_author
    FROM tickets t
    ORDER BY t.updated_at DESC
  `);

  function pruneExpiredVaults() {
    if (!Number.isFinite(vaultTtlDays) || vaultTtlDays <= 0) return;
    const cutoff = Date.now() - vaultTtlDays * 24 * 60 * 60 * 1000;
    const result = pruneVaultStmt.run(cutoff);
    if (result.changes > 0) {
      console.log(`Pruned ${result.changes} expired vault(s)`);
    }
  }

  pruneExpiredVaults();
  const pruneInterval = setInterval(pruneExpiredVaults, 24 * 60 * 60 * 1000);
  pruneInterval.unref();

  function setCorsHeaders(req, res) {
    const origin = req.headers.origin;
    if (allowedOrigins.includes('*')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    } else if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    } else if (allowedOrigins.length === 1) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigins[0]);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Feedback-Token, Authorization');
  }

  function sendJson(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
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

      // Admin ticket routes
      if (pathname === '/admin/tickets' || pathname.startsWith('/admin/tickets/')) {
        if (!isAdminAuthorized(req, adminToken)) {
          res.writeHead(401);
          return res.end('Unauthorized');
        }

        if (req.method === 'GET' && pathname === '/admin/tickets') {
          const tickets = listAdminTicketsStmt.all();
          return sendJson(res, 200, { tickets });
        }

        const adminReplyMatch = pathname.match(/^\/admin\/tickets\/([^/]+)\/messages$/);
        if (req.method === 'POST' && adminReplyMatch) {
          const ticketId = adminReplyMatch[1];
          const ticket = getTicketStmt.get(ticketId);
          if (!ticket) {
            res.writeHead(404);
            return res.end('Not found');
          }

          const payload = await readJsonBody(req, maxBodyBytes);
          const body = validateBodyText(payload?.body);
          if (!body) {
            res.writeHead(400);
            return res.end('Invalid message body');
          }

          const now = Date.now();
          const info = insertMessageStmt.run(ticketId, 'admin', body, now);
          touchTicketStmt.run(now, ticketId);

          return sendJson(res, 201, {
            id: Number(info.lastInsertRowid),
            author: 'admin',
            body,
            created_at: now,
          });
        }

        const adminTicketMatch = pathname.match(/^\/admin\/tickets\/([^/]+)$/);
        if (adminTicketMatch) {
          const ticketId = adminTicketMatch[1];

          if (req.method === 'GET') {
            const ticket = getTicketStmt.get(ticketId);
            if (!ticket) {
              res.writeHead(404);
              return res.end('Not found');
            }
            const messages = listTicketMessagesStmt.all(ticketId);
            return sendJson(res, 200, {
              ticket: {
                id: ticket.id,
                user_alias: ticket.user_hash.slice(0, 6),
                created_at: ticket.created_at,
                updated_at: ticket.updated_at,
              },
              messages,
            });
          }

          if (req.method === 'DELETE') {
            const result = deleteTicketStmt.run(ticketId);
            if (result.changes === 0) {
              res.writeHead(404);
              return res.end('Not found');
            }
            return sendJson(res, 200, { ok: true });
          }
        }

        res.writeHead(404);
        return res.end('Not found');
      }

      // User ticket routes
      if (pathname === '/tickets' || pathname.startsWith('/tickets/')) {
        const userHash = parseUserToken(req);
        if (!userHash) {
          res.writeHead(401);
          return res.end('Invalid feedback token');
        }

        if (req.method === 'GET' && pathname === '/tickets') {
          const tickets = listUserTicketsStmt.all(userHash);
          return sendJson(res, 200, { tickets });
        }

        if (req.method === 'POST' && pathname === '/tickets') {
          const payload = await readJsonBody(req, maxBodyBytes);
          if (typeof payload?.website === 'string' && payload.website.trim().length > 0) {
            const now = Date.now();
            return sendJson(res, 201, {
              id: randomUUID(),
              created_at: now,
              updated_at: now,
            });
          }

          const body = validateBodyText(payload?.body);
          if (!body) {
            res.writeHead(400);
            return res.end('Invalid message body');
          }

          const { cnt } = countUserTicketsStmt.get(userHash);
          if (cnt >= MAX_TICKETS_PER_USER) {
            res.writeHead(429);
            return res.end('Ticket limit reached');
          }

          const id = randomUUID();
          const now = Date.now();
          insertTicketStmt.run(id, userHash, now, now);
          insertMessageStmt.run(id, 'user', body, now);

          notifyWebhook(
            feedbackWebhookUrl,
            `New feedback from User #${userHash.slice(0, 6)}:\n${body.slice(0, 300)}`
          );

          return sendJson(res, 201, {
            id,
            created_at: now,
            updated_at: now,
          });
        }

        const userReplyMatch = pathname.match(/^\/tickets\/([^/]+)\/messages$/);
        if (req.method === 'POST' && userReplyMatch) {
          const ticketId = userReplyMatch[1];
          const ticket = getTicketStmt.get(ticketId);
          if (!ticket || ticket.user_hash !== userHash) {
            res.writeHead(404);
            return res.end('Not found');
          }

          const payload = await readJsonBody(req, maxBodyBytes);
          const body = validateBodyText(payload?.body);
          if (!body) {
            res.writeHead(400);
            return res.end('Invalid message body');
          }

          const { cnt } = countTicketMessagesStmt.get(ticketId);
          if (cnt >= MAX_MESSAGES_PER_TICKET) {
            res.writeHead(400);
            return res.end('Message limit reached for this ticket');
          }

          const now = Date.now();
          const info = insertMessageStmt.run(ticketId, 'user', body, now);
          touchTicketStmt.run(now, ticketId);

          notifyWebhook(
            feedbackWebhookUrl,
            `New reply from User #${userHash.slice(0, 6)}:\n${body.slice(0, 300)}`
          );

          return sendJson(res, 201, {
            id: Number(info.lastInsertRowid),
            author: 'user',
            body,
            created_at: now,
          });
        }

        const userTicketMatch = pathname.match(/^\/tickets\/([^/]+)$/);
        if (req.method === 'GET' && userTicketMatch) {
          const ticketId = userTicketMatch[1];
          const ticket = getTicketStmt.get(ticketId);
          if (!ticket || ticket.user_hash !== userHash) {
            res.writeHead(404);
            return res.end('Not found');
          }
          const messages = listTicketMessagesStmt.all(ticketId);
          return sendJson(res, 200, {
            ticket: {
              id: ticket.id,
              created_at: ticket.created_at,
              updated_at: ticket.updated_at,
            },
            messages,
          });
        }

        res.writeHead(404);
        return res.end('Not found');
      }

      // Cloud sync vault routes
      const storageId = pathname.slice(1);
      if (!/^[a-f0-9]{64}$/.test(storageId)) {
        res.writeHead(400);
        return res.end('Invalid storage ID');
      }

      if (req.method === 'GET') {
        const row = getVaultStmt.get(storageId);
        if (!row) {
          res.writeHead(404);
          return res.end('Not found');
        }
        touchVaultStmt.run(Date.now(), storageId);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(row.payload);
      }

      if (req.method === 'PUT') {
        const parsed = await readJsonBody(req, maxBodyBytes);
        upsertVaultStmt.run(storageId, JSON.stringify(parsed), Date.now());
        res.writeHead(200);
        return res.end('OK');
      }

      res.writeHead(405);
      res.end();
    } catch (err) {
      if (err && typeof err.status === 'number') {
        if (!res.headersSent) {
          res.writeHead(err.status);
          res.end(err.message);
        }
        return;
      }
      console.error('Request error:', err);
      if (!res.headersSent) {
        res.writeHead(500);
        res.end('Internal server error');
      } else {
        res.end();
      }
    }
  });

  function close() {
    clearInterval(pruneInterval);
    return new Promise((resolve) => {
      server.close(() => {
        db.close();
        resolve();
      });
    });
  }

  return { server, db, close, port };
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  const { server, close, port } = createSyncServer();
  const dbPath = process.env.DB_PATH || '/data/sync.db';

  server.listen(port, '0.0.0.0', () => {
    console.log(`Sync server listening on http://0.0.0.0:${port} (db: ${dbPath})`);
  });

  const shutdown = () => {
    void close().then(() => process.exit(0));
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
