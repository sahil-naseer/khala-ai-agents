import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../functions/api/[[path]].js';
import { isOriginAllowed, publicError } from '../src/agent-core.js';
import { createApp } from '../server.js';

const SELF = 'https://khala-ai-agents.pages.dev';
const SHOP = 'https://tamyiz.pages.dev';
const EVIL = 'https://evil.example';
const GOOD = [SHOP, 'https://abc123.tamyiz.pages.dev', 'http://localhost:5173', 'http://localhost:8788', SELF];
const BAD = [EVIL, 'null', 'https://tamyiz.pages.dev.evil.example', 'https://eviltamyiz.pages.dev',
  'http://tamyiz.pages.dev', 'http://a.tamyiz.pages.dev', 'https://evil.example/.tamyiz.pages.dev'];

let ip = 0;
const call = (path, { method = 'GET', origin, body, env = {}, type = 'application/json' } = {}) =>
  onRequest({
    env,
    request: new Request(SELF + path, {
      method,
      headers: { 'CF-Connecting-IP': `t${ip++}`, 'Content-Type': type, ...(origin && { Origin: origin }) },
      body
    })
  });
const question = JSON.stringify({ clientId: 'tamyiz', message: 'How can I contact support?' });
const open = JSON.stringify({ clientId: 'tamyiz', message: 'zzz something unusual qqq' });

test('only listed websites match', () => {
  const client = { allowedOrigins: [SHOP, 'https://*.tamyiz.pages.dev', 'http://localhost:5173', 'http://localhost:8788'] };
  for (const o of GOOD) assert.equal(isOriginAllowed(o, SELF, client), true, o);
  for (const o of BAD) assert.equal(isOriginAllowed(o, SELF, client), false, o);
  assert.equal(isOriginAllowed(SHOP, SELF, {}), false);
  assert.equal(isOriginAllowed(undefined, SELF, {}), true);
});

test('edge: Vee works on every listed site and is refused elsewhere', async () => {
  for (const origin of GOOD) {
    const pre = await call('/api/chat', { method: 'OPTIONS', origin });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('Access-Control-Allow-Origin'), origin);
    assert.match(pre.headers.get('Access-Control-Allow-Headers'), /Content-Type/);
    for (const res of [await call('/api/clients/tamyiz/config', { origin }),
      await call('/api/chat', { method: 'POST', origin, body: question })]) {
      assert.equal(res.status, 200, origin);
      assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
      assert.equal(res.headers.get('Vary'), 'Origin');
    }
  }
  for (const origin of BAD) {
    const results = [await call('/api/chat', { method: 'OPTIONS', origin }),
      await call('/api/clients/tamyiz/config', { origin }),
      await call('/api/chat', { method: 'POST', origin, body: question }),
      // text/plain skips the browser's preflight, so the server must refuse it itself
      await call('/api/chat', { method: 'POST', origin, body: question, type: 'text/plain' })];
    for (const res of results) {
      assert.equal(res.status, 403, origin);
      assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
    }
  }
});

test('edge: a provider error never reaches the visitor or spends a second call', async (t) => {
  for (const code of [400, 401, 403]) {
    let calls = 0;
    const mock = t.mock.method(globalThis, 'fetch', async (url) => {
      if (String(url).includes('generativelanguage')) {
        calls += 1;
        return new Response('PROVIDER-DETAIL project 12345', { status: code });
      }
      return new Response('{}', { status: 503 });
    });
    t.mock.method(console, 'warn', () => {});
    const res = await call('/api/chat', { method: 'POST', origin: SHOP, body: open, env: { GEMINI_API_KEY: 'k' } });
    const text = await res.text();
    mock.mock.restore();
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(text).mode, 'fallback');
    assert.doesNotMatch(text, /PROVIDER-DETAIL|12345/);
    assert.equal(calls, 1);
  }
});

test('publicError hides everything except our own 4xx messages', () => {
  assert.deepEqual(publicError(new Error('secret path')), { status: 500, message: 'Internal server error' });
  assert.equal(publicError(Object.assign(new Error('x'), { statusCode: 502 })).message, 'Internal server error');
  assert.deepEqual(publicError(Object.assign(new Error('Not found.'), { statusCode: 404 })), { status: 404, message: 'Not found.' });
});

test('edge and Express hide unexpected errors', async (t) => {
  t.mock.method(console, 'error', () => {});
  const edge = await call('/api/clients/%E0%A4%A/config', { origin: SHOP });
  assert.deepEqual([edge.status, (await edge.json()).error], [500, 'Internal server error']);
  const server = createApp({ clientsDir: '/nonexistent-secret-dir' }).listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/clients`);
    assert.deepEqual([res.status, (await res.json()).error], [500, 'Internal server error']);
  } finally {
    server.close();
  }
});

test('Express applies the same rules', async (t) => {
  const key = process.env.GEMINI_API_KEY;
  t.after(() => { if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key; });
  delete process.env.GEMINI_API_KEY;
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (origin, path, init = {}) =>
    fetch(base + path, { ...init, headers: { Origin: origin, 'Content-Type': 'application/json' } });
  try {
    for (const [origin, ok] of [[SHOP, true], [base, true], [EVIL, false]]) {
      const pre = await send(origin, '/api/chat', { method: 'OPTIONS' });
      assert.equal(pre.status, ok ? 204 : 403);
      for (const res of [await send(origin, '/api/clients/tamyiz/config'),
        await send(origin, '/api/chat', { method: 'POST', body: question })]) {
        assert.equal(res.status, ok ? 200 : 403);
        assert.equal(res.headers.get('access-control-allow-origin'), ok ? origin : null);
      }
    }
  } finally {
    server.close();
  }
});

test('Express: a provider error becomes an FAQ answer', async (t) => {
  const { generateAgentReply, loadClientConfig } = await import('../src/agent.js');
  const key = process.env.GEMINI_API_KEY;
  t.after(() => { if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key; });
  process.env.GEMINI_API_KEY = 'k';
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async () =>
    new Response(JSON.stringify({ error: { code: 403, message: 'PROVIDER-DETAIL' } }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }));
  const result = await generateAgentReply({ client: await loadClientConfig('tamyiz'), message: 'zzz unusual qqq' });
  assert.equal(result.mode, 'fallback');
  assert.doesNotMatch(result.reply, /PROVIDER-DETAIL/);
});
