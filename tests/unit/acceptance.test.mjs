import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHandler } from '../../server/app.mjs';
import { openStore } from '../../server/store.mjs';
import { validateAiOutput, runAi } from '../../server/ai.mjs';
import { loadFixture, readPdf } from '../../server/pdf.mjs';
import { validateDeadline, validateScores, validateVideoSeconds, weightedTotal } from '../../server/rules.mjs';
import { edgeStore } from '../../worker/store.mjs';
import mock from '../../mock-data.json' with { type: 'json' };

test('the six weights, integer scores, deadline and video boundary agree with the rules', () => {
  const { criteria } = mock;
  const score = (value) => Object.fromEntries(criteria.map(({ id }) => [id, value]));
  assert.equal(criteria.reduce((sum, item) => sum + item.weight, 0), 100);
  assert.equal(weightedTotal(criteria, validateScores(criteria, score(1))), 20);
  assert.equal(weightedTotal(criteria, validateScores(criteria, score(5))), 100);
  assert.throws(() => validateScores(criteria, score(5.1)), { code: 'INVALID_SCORE' });
  assert.throws(() => validateScores(criteria, {}), { code: 'INVALID_SCORES' });
  assert.doesNotThrow(() => validateDeadline('2026-12-19T23:59:00+07:00', 'open', Date.parse('2026-12-19T23:58:59+07:00')));
  assert.throws(() => validateDeadline('2026-12-19T23:59:00+07:00', 'open', Date.parse('2026-12-19T23:59:00+07:00')), { code: 'DEADLINE_CLOSED' });
  assert.doesNotThrow(() => validateVideoSeconds(180));
  assert.throws(() => validateVideoSeconds(181), { code: 'VIDEO_TOO_LONG' });
  assert.match(validateVideoSeconds(undefined), /thủ công/);
});

test('PDF parser reads Vietnamese evidence from generated files and enforces page and byte limits', async () => {
  const file = await loadFixture('a-revised');
  const parsed = await readPdf(file);
  assert.equal(parsed.pages.length, 1);
  assert.match(parsed.pages[0].text, /Nhóm thử 5 sinh viên/u);
  assert.match(parsed.pages[0].text, /7,4\s+3,1/u);
  const booklet = await loadFixture('booklet');
  assert.equal((await readPdf(booklet, { maxPages: 20 })).pages.length, 2);
  await assert.rejects(() => readPdf(booklet), { code: 'PDF_PAGES' });
  await assert.rejects(() => readPdf({ name: 'memo.pdf', base64: Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64') }), { code: 'PDF_SIZE' });
  await assert.rejects(() => readPdf({ name: 'memo.pdf', base64: Buffer.from('%PDF-1.4\nmalformed').toString('base64') }), { code: 'PDF_INVALID' });
});

test('draft outputs reject a forged quote, missing criterion and scores', () => {
  const input = { criteria: [{ id: 'insight' }], pages: [{ page: 1, text: 'Mẫu nhỏ: chỉ có 5 người.' }] };
  const row = { criterionId: 'insight', evidence: [{ page: 1, quote: 'chỉ có 5 người' }], gap: 'Mẫu nhỏ', question: 'Ai tham gia?', suggestion: 'Tăng số người thử.' };
  assert.deepEqual(validateAiOutput('draft', { items: [row], issues: [] }, input).items[0], row);
  assert.throws(() => validateAiOutput('draft', { items: [{ ...row, score: 4 }], issues: [] }, input), { code: 'AI_SCHEMA' });
  assert.throws(() => validateAiOutput('draft', { items: [{ ...row, criterionId: 'invented' }], issues: [] }, input), { code: 'AI_SCHEMA' });
  assert.throws(() => validateAiOutput('draft', { items: [{ ...row, evidence: [{ page: 2, quote: row.evidence[0].quote }] }], issues: [] }, input), { code: 'AI_CITATION' });
  assert.throws(() => validateAiOutput('draft', { items: [{ ...row, gap: 'Điểm gợi ý: 4/5' }], issues: [] }, input), { code: 'AI_DRAFT_SCORE' });
});

test('sample analysis recognizes the exact fixture and rejects a changed memo', async () => {
  const { pages } = await loadFixture('a-revised');
  const options = { mode: 'sample', fixtureId: 'a-revised' };
  const parsed = await runAi('draft', { criteria: mock.criteria, pages }, options);
  assert.equal(parsed.mode, 'sample');
  assert.match(JSON.stringify(parsed.items), /7,4 \| 3,1/);
  assert.ok(parsed.items.every((item) => !Object.hasOwn(item, 'score')));
  await assert.rejects(() => runAi('draft', { criteria: mock.criteria, pages: [{ page: 1, text: 'Bài khác' }] }, options), { code: 'SAMPLE_MISMATCH' });
});

test('edge session storage saves a private chunked PDF atomically and blocks a stale version', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(await readFile(new URL('../../drizzle/0000_demo.sql', import.meta.url), 'utf8'));
  sqlite.exec(await readFile(new URL('../../drizzle/0001_ai_operations.sql', import.meta.url), 'utf8'));
  const d1 = {
    prepare(query) {
      return { bind(...args) {
        const statement = sqlite.prepare(query);
        const params = args.map((value) => value instanceof ArrayBuffer ? new Uint8Array(value) : value);
        return {
          first: async () => statement.get(...params),
          all: async () => ({ results: statement.all(...params) }),
          run: () => ({ meta: statement.run(...params) }),
        };
      } };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const store = edgeStore(d1);
  const id = await store.create({ demo: true });
  const other = await store.create({ demo: true });
  const bytes = Buffer.alloc(2 * 1024 * 1024, 23);
  assert.equal(await store.save(id, { saved: true }, { expectedVersion: 0, addFiles: [{ id: 'sample', bytes }] }), 1);
  assert.deepEqual((await store.get(id)).state, { saved: true });
  assert.deepEqual(await store.file(id, 'sample'), bytes);
  assert.equal(await store.file(other, 'sample'), undefined);
  await assert.rejects(() => store.save(id, {}, { expectedVersion: 0, reset: true }), { code: 'SESSION_CONFLICT' });
  assert.deepEqual(await store.file(id, 'sample'), bytes);
  assert.equal(await store.save(id, {}, { expectedVersion: 1, reset: true }), 2);
  assert.equal(await store.file(id, 'sample'), undefined);
  assert.equal(await store.reserveDaily('ai', 1), true);
  assert.equal(await store.reserveDaily('ai', 1), false);
  const extraSessions = await Promise.all(Array.from({ length: 41 }, () => store.create({ demo: true })));
  assert.equal(new Set(extraSessions).size, 41);
});

test('concurrent submissions from independent handlers return the same receipt', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'hustly-submission-test-'));
  const storage = openStore(directory);
  t.after(async () => { storage.close(); await rm(directory, { recursive: true, force: true }); });
  const handlerA = createHandler(storage);
  const handlerB = createHandler(storage);
  const origin = 'https://judge.example.com';
  const first = await handlerA(new Request(`${origin}/api/session`));
  const cookie = first.headers.get('set-cookie').split(';')[0];
  const submit = (handler, route, input) => handler(new Request(`${origin}${route}`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(input),
  }));
  assert.equal((await submit(handlerA, '/api/reset', { preset: 'guided' })).status, 200);
  const { videoUrl, prototypeUrl } = mock.fixtures['a-final'];
  const input = { fixtureId: 'a-final', videoUrl, prototypeUrl };
  const [firstReply, nextReply] = await Promise.all([submit(handlerA, '/api/submission', input), submit(handlerB, '/api/submission', input)]);
  assert.equal(firstReply.status, 200);
  assert.equal(nextReply.status, 200);
  const [firstSubmission, nextSubmission] = await Promise.all([firstReply.json(), nextReply.json()]);
  assert.ok(firstSubmission.data.receipt);
  assert.equal(firstSubmission.data.receipt, nextSubmission.data.receipt);
  assert.equal(firstSubmission.data.id, nextSubmission.data.id);
});
