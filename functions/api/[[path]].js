import {
  getEdgeClients,
  getEdgeClient,
  getPublicClientConfig,
  generateEdgeReply
} from '../../src/edge-agent.js';
import { isOriginAllowed, publicError } from '../../src/agent-core.js';

function corsHeaders(origin) {
  return {
    Vary: 'Origin',
    ...(origin && {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    })
  };
}

const BLOCKED = 'This website is not allowed to use this assistant.';

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 30;
const ipHits = new Map();

function checkRateLimit(ip) {
  const now = Date.now();
  const timestamps = (ipHits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    return false;
  }
  timestamps.push(now);
  ipHits.set(ip, timestamps);
  return true;
}

function jsonResponse(data, status = 200, origin = null) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(origin)
    }
  });
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const allowed = (client) => isOriginAllowed(origin, url.origin, client);
  // Preflights name no client, so answer them if any client allows this website. Each
  // request is then checked again against the client it asks for.
  const anyAllowed = getEdgeClients().some(({ id }) => allowed(getEdgeClient(id)));
  const readable = anyAllowed ? origin : null;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: anyAllowed ? 204 : 403, headers: corsHeaders(readable) });
  }

  const respond = (data, status = 200) => jsonResponse(data, status, readable);

  try {
    const cleanPath = url.pathname.replace(/\/+$/, '');
    const method = request.method.toUpperCase();

    if (cleanPath === '/api/health' && method === 'GET') {
      const apiKey = env?.GEMINI_API_KEY;
      const hasKey = Boolean(apiKey && apiKey.trim() && apiKey !== 'your_gemini_api_key_here');
      return respond({ ok: true, mode: hasKey ? 'gemini' : 'demo' });
    }

    if (cleanPath === '/api/clients' && method === 'GET') {
      return respond({ clients: getEdgeClients() });
    }

    const configMatch = cleanPath.match(/^\/api\/clients\/([^/]+)\/config$/);
    if (configMatch && method === 'GET') {
      const client = getEdgeClient(decodeURIComponent(configMatch[1]));
      if (!allowed(client)) return respond({ error: BLOCKED }, 403);
      return respond(getPublicClientConfig(client));
    }

    if (cleanPath === '/api/chat' && method === 'POST') {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (!checkRateLimit(ip)) {
        return respond({ error: 'Too many requests. Please slow down.' }, 429);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return respond({ error: 'Invalid JSON request body.' }, 400);
      }

      const { clientId = 'tamyiz', message, history = [] } = body || {};
      if (typeof message !== 'string' || !message.trim()) {
        return respond({ error: 'Message is required.' }, 400);
      }
      if (message.length > 2000) {
        return respond({ error: 'Message exceeds 2000 characters.' }, 400);
      }

      const client = getEdgeClient(clientId);
      if (!allowed(client)) return respond({ error: BLOCKED }, 403);
      const result = await generateEdgeReply({
        client,
        message: message.trim(),
        history,
        env
      });

      return respond({
        clientId: client.id,
        reply: result.reply,
        mode: result.mode
      });
    }

    return respond({ error: 'Not found' }, 404);
  } catch (err) {
    const { status, message } = publicError(err);
    if (status >= 500) {
      console.error('[edge api error]', err);
    }
    return respond({ error: message }, status);
  }
}
