import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHandler } from '../../server/app.mjs';
import { openStore } from '../../server/store.mjs';
import { loadFixture } from '../../server/pdf.mjs';
import demo from '../../mock-data.json' with { type: 'json' };

const origin = 'https://judge.example.test';
const providerUrl = 'https://api.openai.com/v1/chat/completions';
const mockApiKey = 'synthetic-only';

function mockProvider(t, respond) {
  return t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(url, providerUrl);
    assert.equal(options.headers.authorization, `Bearer ${mockApiKey}`);
    return respond(options);
  });
}

async function makeSession(t, { dailyLimit = 60, reserveAttempt } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'hustly-ai-provider-'));
  const store = openStore(directory);
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const handler = createHandler(store, { ai: { apiKey: mockApiKey, dailyLimit, reserveAttempt } });
  const started = await handler(new Request(`${origin}/api/session`));
  assert.equal(started.status, 200);
  const cookie = started.headers.get('set-cookie').split(';', 1)[0];

  const api = (path, body) => handler(new Request(`${origin}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  assert.equal((await api('/api/reset', { preset: 'guided' })).status, 200);
  return api;
}

const draft = (api) => api('/api/drafts', { mode: 'live', fixtureId: 'a-revised' });
const draftOutput = (evidence = []) => ({
  items: demo.criteria.map(({ id }, index) => ({
    criterionId: id, evidence: index === 0 ? evidence : [],
    gap: 'Chưa đủ số liệu.', question: 'Nhóm đã đo ra sao?', suggestion: 'Thử trên nhóm lớn hơn.',
  })),
  issues: [],
});
const completion = (content) => Response.json({ choices: [{ message: { content } }] });

async function expectFailure(api, response, status, code) {
  assert.equal(response.status, status);
  const body = await response.json();
  assert.equal(body.error.code, code);
  assert.match(body.error.message, /thử lại|lượt AI/iu);
  assert.equal(Object.hasOwn(body, 'data'), false);
  assert.deepEqual((await (await api('/api/drafts')).json()).data, []);
}

test('a provider body timeout retries once and leaves no draft or sample result', async (t) => {
  const timeouts = t.mock.method(AbortSignal, 'timeout', (milliseconds) => {
    assert.equal(milliseconds, 35_000);
    const controller = new AbortController();
    setImmediate(() => controller.abort(new DOMException('Synthetic timeout', 'TimeoutError')));
    return controller.signal;
  });
  const provider = mockProvider(t, ({ signal }) => new Response(new ReadableStream({
    start(controller) {
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    },
  })));
  const reservations = [];
  const api = await makeSession(t, { reserveAttempt: () => reservations.push('attempt') });

  await expectFailure(api, await draft(api), 503, 'AI_TIMEOUT');
  assert.equal(provider.mock.callCount(), 2);
  assert.equal(timeouts.mock.callCount(), 2);
  assert.equal(reservations.length, 2);
});

test('the production quota rule denies retry before the provider is called again', async (t) => {
  const provider = mockProvider(t, () => new Response(null, { status: 429 }));
  const api = await makeSession(t, { dailyLimit: 1 });

  await expectFailure(api, await draft(api), 429, 'AI_GLOBAL_QUOTA');
  assert.equal(provider.mock.callCount(), 1);
});

test('invalid JSON and schema failures never retry or save a draft', async (t) => {
  const replies = [new Response('{'), completion(JSON.stringify({ items: [] }))];
  const provider = mockProvider(t, () => replies.shift());
  const api = await makeSession(t);

  await expectFailure(api, await draft(api), 502, 'AI_SCHEMA');
  await expectFailure(api, await draft(api), 502, 'AI_SCHEMA');
  assert.equal(provider.mock.callCount(), 2);
});

test('wrong-page and blank quotes from a real PDF input do not produce a draft', async (t) => {
  const file = await loadFixture('a-revised');
  const replies = [
    draftOutput([{ page: 2, quote: 'Nhóm thử 5 sinh viên' }]),
    draftOutput([{ page: 1, quote: '   ' }]),
  ];
  const provider = mockProvider(t, () => completion(JSON.stringify(replies.shift())));
  const api = await makeSession(t);
  const analyze = () => api('/api/drafts', { mode: 'live', file: { name: file.name, base64: file.base64 } });

  await expectFailure(api, await analyze(), 502, 'AI_CITATION');
  await expectFailure(api, await analyze(), 502, 'AI_CITATION');
  assert.equal(provider.mock.callCount(), 2);
});
