import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test, { after, before } from 'node:test';
import { build } from 'esbuild';
import data from '../../mock-data.json' with { type: 'json' };

const root = new URL('../../', import.meta.url);
const origin = 'https://worker.example.test';
const source = 'Insight 100%.';
const rubric = {
  criteria: [{
    id: 'insight', name: 'Insight', description: 'Đo chất lượng dẫn chứng', weight: 100,
    levels: { 1: 'Chưa có dẫn chứng', 3: 'Có dẫn chứng', 5: 'Dẫn chứng rõ ràng' },
    inferred: false, source: { page: null, quote: source },
  }],
};
let directory, workers;

function d1Binding(db) {
  return {
    prepare(query) {
      return { bind(...args) {
        const statement = db.prepare(query);
        const params = args.map(value => value instanceof ArrayBuffer ? new Uint8Array(value) : value);
        return {
          first: async () => statement.get(...params) ?? null,
          all: async () => ({ results: statement.all(...params) }),
          batchItem() {
            return statement.columns().length > 0
              ? { results: statement.all(...params) }
              : { meta: statement.run(...params) };
          },
        };
      } };
    },
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.batchItem());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'hustly-edge-ai-'));
  const fixtures = Object.fromEntries(await Promise.all(Object.entries(data.fixtures).map(async ([id, fixture]) =>
    [id, (await readFile(new URL(fixture.path, root))).toString('base64')])));
  const { outputFiles: [bundle] } = await build({
    absWorkingDir: fileURLToPath(root), entryPoints: ['worker/index.mjs'], bundle: true, write: false,
    platform: 'neutral', format: 'esm', target: 'es2024', conditions: ['workerd', 'worker', 'import'], external: ['node:*'],
    plugins: [{
      name: 'synthetic-worker-test-assets',
      setup(tool) {
        tool.onResolve({ filter: /^virtual:hustly-assets$/ }, args => ({ path: args.path, namespace: 'fixture-assets' }));
        tool.onLoad({ filter: /.*/, namespace: 'fixture-assets' }, () => ({
          contents: 'export const assets = {}; export const fixtures = ' + JSON.stringify(fixtures),
        }));
      },
    }],
  });
  workers = await Promise.all(['a', 'b'].map(async name => {
    const path = join(directory, name + '.mjs');
    await writeFile(path, bundle.contents);
    return (await import(pathToFileURL(path))).default;
  }));
});

after(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function sandbox(t, { priorSchema } = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const migrations = new URL('drizzle/', root);
  for (const name of (await readdir(migrations)).filter(file => file.endsWith('.sql')).sort()) {
    db.exec(await readFile(new URL(name, migrations), 'utf8'));
    if (name === '0000_demo.sql') priorSchema?.(db);
  }
  const env = { DB: d1Binding(db), AI_API_KEY: 'synthetic-provider-only' };
  function call(isolate, path, body, cookie) {
    return workers[isolate].fetch(new Request(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
  }
  async function session() {
    const response = await call(0, '/api/session');
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie').split(';', 1)[0];
    assert.equal((await call(0, '/api/actor', { role: 'organizer' }, cookie)).status, 200);
    return cookie;
  }
  const extract = (isolate, cookie, text = source) => call(isolate, '/api/rubric/extract', { mode: 'live', text }, cookie);
  return { db, env, call, session, extract };
}

function completion(content = JSON.stringify(rubric)) {
  return Response.json({ choices: [{ message: { content } }], usage: { prompt_tokens: 120, completion_tokens: 50 } });
}

function stubProvider(t, reply) {
  return t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(options.headers.authorization, 'Bearer synthetic-provider-only');
    return reply(options);
  });
}

test('two independent Worker module instances share in-flight protection and a successful result', { timeout: 7_000 }, async t => {
  const { db, env, extract, session } = await sandbox(t);
  env.AI_DAILY_LIMIT = '1';
  const cookie = await session();
  const firstEntered = Promise.withResolvers();
  const secondEntered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let calls = 0;
  stubProvider(t, async () => {
    (++calls === 1 ? firstEntered : secondEntered).resolve();
    await release.promise;
    return completion();
  });

  const first = extract(0, cookie);
  await firstEntered.promise;
  const second = extract(1, cookie);
  const observed = await Promise.race([
    second.then(response => ({ response })),
    secondEntered.promise.then(() => ({ duplicate: true })),
  ]);
  release.resolve();
  assert.equal((await first).status, 200);
  assert.equal(observed.duplicate, undefined, 'the second isolate called the provider while the first was in flight');
  assert.equal(observed.response.status, 409);
  assert.equal((await observed.response.json()).error.code, 'AI_IN_PROGRESS');

  const repeated = await extract(1, cookie);
  assert.equal(repeated.status, 200);
  assert.equal((await repeated.json()).data.meta.cached, true);
  const other = await extract(1, cookie, 'Một bộ rubric mới.');
  assert.equal(other.status, 429);
  assert.equal((await other.json()).error.code, 'AI_GLOBAL_QUOTA');
  assert.equal(calls, 1);
  const [entry] = db.prepare('SELECT operation_key, result FROM ai_operations').all();
  assert.match(entry.operation_key, /^[a-f0-9]{64}$/);
  assert.equal(JSON.parse(entry.result).choices, undefined);
  assert.doesNotMatch(entry.result, /synthetic-provider-only/);
});

test('a provider error frees its lease and permits a fresh attempt in another Worker', async t => {
  const { db, extract, session } = await sandbox(t);
  const cookie = await session();
  let calls = 0;
  stubProvider(t, () => ++calls === 1 ? completion('{') : completion());
  const bad = await extract(0, cookie);
  assert.equal(bad.status, 502);
  assert.equal((await bad.json()).error.code, 'AI_SCHEMA');
  assert.equal(db.prepare('SELECT COUNT(*) AS rows FROM ai_operations').get().rows, 0);
  const fixed = await extract(1, cookie);
  assert.equal(fixed.status, 200);
  assert.equal((await fixed.json()).data.meta.cached, false);
  assert.equal(calls, 2);
});

test('provider redirects are not followed or retried on the Worker', async t => {
  const { db, extract, session } = await sandbox(t);
  const cookie = await session();
  const provider = stubProvider(t, () =>
    new Response(null, { status: 307, headers: { Location: 'https://unexpected.example.test/' } }));
  const response = await extract(0, cookie);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'AI_PROVIDER');
  assert.equal(provider.mock.callCount(), 1);
  assert.equal(provider.mock.calls[0].arguments[1].redirect, 'manual');
  assert.equal(db.prepare('SELECT COUNT(*) AS rows FROM ai_operations').get().rows, 0);
});

test('cache results stay in their session and cannot be restored by a request that outlives reset', { timeout: 7_000 }, async t => {
  const { db, call, extract, session } = await sandbox(t);
  const cookie = await session();
  const otherCookie = await session();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let calls = 0;
  stubProvider(t, async () => {
    if (++calls === 3) {
      entered.resolve();
      await release.promise;
    }
    return completion();
  });
  assert.equal((await extract(0, cookie)).status, 200);
  const unrelated = await extract(1, otherCookie);
  assert.equal(unrelated.status, 200);
  assert.equal((await unrelated.json()).data.meta.cached, false);

  const slow = extract(0, cookie, source + ' Another criterion.');
  await entered.promise;
  try {
    assert.equal((await call(1, '/api/reset', { preset: 'fresh' }, cookie)).status, 200);
    assert.equal((await call(1, '/api/actor', { role: 'organizer' }, cookie)).status, 200);
    const ownId = cookie.slice(cookie.indexOf('=') + 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS rows FROM ai_operations WHERE session_id = ?').get(ownId).rows, 0);
  } finally {
    release.resolve();
  }
  const outdated = await slow;
  assert.equal(outdated.status, 409);
  assert.equal((await outdated.json()).error.code, 'SESSION_CONFLICT');
  const retried = await extract(1, cookie);
  assert.equal(retried.status, 200);
  assert.equal((await retried.json()).data.meta.cached, false);
  assert.equal(calls, 4);
});

test('the additive migration keeps earlier sessions usable and an expired result is recomputed', async t => {
  const legacyId = 'd'.repeat(64);
  const { db, extract } = await sandbox(t, {
    priorSchema(db) {
      db.prepare('INSERT INTO sessions (id, expires, state) VALUES (?, ?, ?)').run(
        legacyId, Date.now() + 60_000, JSON.stringify({ actor: { role: 'organizer', teamId: 'a', judgeId: 'j1' } }),
      );
    },
  });
  const cookie = 'hustly_judge=' + legacyId;
  let calls = 0;
  stubProvider(t, () => { ++calls; return completion(); });
  assert.equal((await extract(0, cookie)).status, 200);
  const first = db.prepare('SELECT expires, result FROM ai_operations WHERE session_id = ?').get(legacyId);
  assert.ok(first.expires > Date.now());
  assert.ok(first.result);
  db.prepare('UPDATE ai_operations SET expires = 0 WHERE session_id = ?').run(legacyId);
  const next = await extract(1, cookie);
  assert.equal(next.status, 200);
  assert.equal((await next.json()).data.meta.cached, false);
  assert.equal(calls, 2);
});

test('reclaiming an expired lease prevents its late owner from replacing the fresh result', { timeout: 7_000 }, async t => {
  const { db, extract, session } = await sandbox(t);
  const cookie = await session();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let calls = 0;
  stubProvider(t, async () => {
    if (++calls === 1) {
      entered.resolve();
      await release.promise;
      const late = structuredClone(rubric);
      late.criteria[0].description = 'Phản hồi muộn';
      return completion(JSON.stringify(late));
    }
    return completion();
  });

  const original = extract(0, cookie);
  await entered.promise;
  try {
    db.exec('UPDATE ai_operations SET expires = 0');
    assert.equal((await extract(1, cookie)).status, 200);
  } finally {
    release.resolve();
  }
  assert.equal((await original).status, 409);
  const cached = await extract(0, cookie);
  const { data: result } = await cached.json();
  assert.equal(cached.status, 200);
  assert.equal(result.meta.cached, true);
  assert.equal(result.criteria[0].description, rubric.criteria[0].description);
  assert.equal(calls, 2);
});

test('same PDF text does not share cached draft results between teams, rubric versions, or models', async t => {
  const { call, env, session } = await sandbox(t);
  const cookie = await session();
  const provider = stubProvider(t, ({ body }) => {
    const parsed = JSON.parse(body);
    const { criteria } = JSON.parse(parsed.messages[1].content);
    return completion(JSON.stringify({
      items: criteria.map(criterion => ({
        criterionId: criterion.id, evidence: [], gap: 'Thiếu số liệu thử nghiệm.',
        question: 'Nhóm đã thử với bao nhiêu người?', suggestion: 'Ghi dữ liệu thời gian làm nhiệm vụ.',
      })),
      issues: [],
    }));
  });
  const roles = (role, teamId) => call(0, '/api/actor', { role, teamId }, cookie);
  const reset = await call(0, '/api/reset', { preset: 'guided' }, cookie);
  const { data: round } = await reset.json();
  assert.equal(reset.status, 200);
  const base64 = (await readFile(new URL(data.fixtures['a-draft'].path, root))).toString('base64');
  const draft = async (isolate, cached) => {
    const response = await call(isolate, '/api/drafts', { mode: 'live', file: { name: 'draft.pdf', base64 } }, cookie);
    const payload = await response.json();
    assert.equal(response.status, 200, payload.error?.message);
    assert.equal(payload.data.meta.cached, cached);
  };
  await draft(0, false);
  await draft(1, true);
  assert.equal((await roles('team', 'b')).status, 200);
  await draft(1, false);
  assert.equal((await roles('organizer', 'b')).status, 200);
  assert.equal((await call(0, '/api/rubric/publish', { criteria: round.rubric.criteria }, cookie)).status, 200);
  assert.equal((await roles('team', 'b')).status, 200);
  await draft(0, false);
  env.AI_MODEL = 'synthetic-other-model';
  await draft(1, false);
  assert.equal(provider.mock.callCount(), 4);
});
