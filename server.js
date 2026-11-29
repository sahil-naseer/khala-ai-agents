import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  loadClientConfig,
  listClients,
  getPublicClientConfig,
  generateAgentReply
} from './src/agent.js';
import { isOriginAllowed, publicError } from './src/agent-core.js';

const BLOCKED = 'This website is not allowed to use this assistant.';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Simple in-memory sliding-window rate limiter per IP.
 */
function createRateLimiter({ windowMs = 60_000, maxRequests = 30 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const timestamps = (hits.get(ip) || []).filter((t) => now - t < windowMs);
    if (timestamps.length >= maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    }
    timestamps.push(now);
    hits.set(ip, timestamps);
    next();
  };
}

export function createApp({ clientsDir } = {}) {
  const app = express();

  const allowed = (req, client) =>
    isOriginAllowed(req.get('Origin'), `${req.protocol}://${req.get('host')}`, client);

  // Same rule as functions/api: preflights name no client, so any client may allow them;
  // each request is then checked against the client it asks for.
  app.use('/api', async (req, res, next) => {
    try {
      res.vary('Origin');
      const summaries = await listClients(clientsDir);
      const clients = await Promise.all(summaries.map(({ id }) => loadClientConfig(id, clientsDir)));
      const ok = clients.some((client) => allowed(req, client));
      if (ok && req.get('Origin')) {
        res.set({
          'Access-Control-Allow-Origin': req.get('Origin'),
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type'
        });
      }
      if (req.method === 'OPTIONS') return res.sendStatus(ok ? 204 : 403);
      next();
    } catch (err) {
      next(err);
    }
  });
  app.use(express.json({ limit: '64kb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  app.get('/api/health', (_req, res) => {
    const hasKey = Boolean(
      process.env.GEMINI_API_KEY &&
      process.env.GEMINI_API_KEY.trim() &&
      process.env.GEMINI_API_KEY !== 'your_gemini_api_key_here'
    );
    res.json({ ok: true, mode: hasKey ? 'gemini' : 'demo' });
  });

  app.get('/api/clients', async (_req, res, next) => {
    try {
      const clients = await listClients(clientsDir);
      res.json({ clients });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/clients/:clientId/config', async (req, res, next) => {
    try {
      const client = await loadClientConfig(req.params.clientId, clientsDir);
      if (!allowed(req, client)) return res.status(403).json({ error: BLOCKED });
      res.json(getPublicClientConfig(client));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/chat', createRateLimiter(), async (req, res, next) => {
    try {
      const { clientId = 'tamyiz', message, history = [] } = req.body || {};
      if (typeof message !== 'string' || !message.trim()) {
        return res.status(400).json({ error: 'Message is required.' });
      }
      if (message.length > 2000) {
        return res.status(400).json({ error: 'Message exceeds 2000 characters.' });
      }

      const client = await loadClientConfig(clientId, clientsDir);
      if (!allowed(req, client)) return res.status(403).json({ error: BLOCKED });
      const result = await generateAgentReply({
        client,
        message: message.trim(),
        history
      });

      res.json({
        clientId: client.id,
        reply: result.reply,
        mode: result.mode
      });
    } catch (err) {
      next(err);
    }
  });

  app.use((err, _req, res, _next) => {
    const { status, message } = publicError(err);
    if (status >= 500) {
      console.error('[server error]', err);
    }
    res.status(status).json({ error: message });
  });

  return app;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  app.listen(port, () => {
    console.log(`Khala AI Agent server running at http://localhost:${port}`);
  });
}
