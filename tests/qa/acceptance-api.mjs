import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';

const origin = process.env.HUSTLY_QA_URL || 'http://127.0.0.1:4173';
const files = process.env.HUSTLY_QA_FIXTURES;
const live = process.env.HUSTLY_QA_LIVE === '1';
const unverifiedVideo = 'https://example.com/demo-video';
const prototypeUrl = 'https://example.com/prototype';
const formal = { fixtureId: 'a-final', videoUrl: unverifiedVideo, prototypeUrl };
const verifiedFormal = {
  fixtureId: 'a-final',
  videoUrl: 'https://example.com/demo/a/video',
  prototypeUrl: 'https://example.com/demo/a/prototype',
};

class Session {
  #cookies = new Map();

  async call(method, path, request) {
    const headers = {};
    if (this.#cookies.size) headers.cookie = [...this.#cookies.values()].join('; ');
    if (request !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(new URL(path, origin), {
      method,
      headers,
      body: request === undefined ? undefined : JSON.stringify(request),
      redirect: 'manual',
      signal: AbortSignal.timeout(85_000),
    });
    for (const setCookie of response.headers.getSetCookie()) {
      const cookie = setCookie.split(';', 1)[0];
      const name = cookie.split('=', 1)[0];
      this.#cookies.set(name, cookie);
    }
    const payload = response.headers.get('content-type')?.includes('application/json')
      ? await response.json() : await response.arrayBuffer();
    return { status: response.status, payload, path };
  }

  get(path) { return this.call('GET', path); }

  post(path, request = {}) { return this.call('POST', path, request); }

  async act(role, id) {
    const options = role === 'team' ? { teamId: id } : role === 'judge' ? { judgeId: id } : {};
    return ok(await this.post('/api/actor', { role, ...options }));
  }

  static async reset(preset) {
    const client = new Session();
    ok(await client.get('/api/session'));
    ok(await client.post('/api/reset', { preset }));
    return client;
  }
}

function ok(result) {
  const { payload, path, status } = result;
  assert.ok(status >= 200 && status < 300, `${path} HTTP ${status} ${payload?.error?.code ?? ''}`);
  assert.ok(Object.hasOwn(payload, 'data'), `${path} must return a data object wrapper`);
  return payload.data;
}

function rejected(result, expectedStatuses) {
  assert.ok(
    expectedStatuses.includes(result.status),
    `${result.path}: expected HTTP ${expectedStatuses.join('/')} and received HTTP ${result.status}`,
  );
  assert.equal(typeof result.payload?.error?.code, 'string');
  assert.equal(typeof result.payload?.error?.message, 'string');
}

function assertNoDraftScores(object) {
  if (!object || typeof object !== 'object') return;
  for (const [key, value] of Object.entries(object)) {
    assert.doesNotMatch(key, /score|rating|rank|probability|percentile|placement|predicted/i);
    assertNoDraftScores(value);
  }
}

function assertNoPrematureScores(object) {
  if (!object || typeof object !== 'object') return;
  for (const [key, value] of Object.entries(object)) {
    assert.doesNotMatch(key, /score|rating|rank|probability|percentile|placement|predicted|^total$|^reason$/i);
    assertNoPrematureScores(value);
  }
}

function assertLive(result, context) {
  assert.equal(result.mode, 'live');
  assert.ok(result.meta?.model, 'model metadata required');
  for (const key of ['durationMs', 'inputTokens', 'outputTokens']) {
    assert.ok(Number.isFinite(result.meta?.[key]) && result.meta[key] >= 0, `valid ${key}`);
  }
  assert.equal(Boolean(result.meta.cached), false, 'fresh input must call provider');
  context.diagnostic(JSON.stringify({
    model: result.meta.model,
    durationMs: result.meta.durationMs,
    inputTokens: result.meta.inputTokens,
    outputTokens: result.meta.outputTokens,
    estimatedUsd: result.meta.estimatedUsd,
    cached: Boolean(result.meta.cached),
  }));
}

function assertCitations(items, pages, supplementalSources = {}) {
  const normalize = (text) => text.normalize('NFC').replace(/\s+/g, ' ').trim();
  const citations = items.flatMap(item => item.evidence);
  assert.ok(citations.length > 0, 'expected citations from readable evidence');
  for (const citation of citations) {
    const source = citation.source;
    const expected = source ? supplementalSources[source] : pages?.find(page => page.page === citation.page)?.text;
    if (source) {
      assert.ok(Object.hasOwn(supplementalSources, source), 'citation source must belong to this submission');
      assert.ok(!Object.hasOwn(citation, 'page'), 'supplemental source must not present an invented PDF page');
    }
    assert.ok(expected && normalize(expected).includes(normalize(citation.quote)),
      `citation does not match ${source ?? 'memo on page ' + citation.page}`);
  }
}

async function file(name) {
  return { name, base64: (await readFile(resolve(files, name))).toString('base64') };
}

test('SET and WEB: app health and all six deep links load an HTML shell', async () => {
  const session = new Session();
  assert.equal(ok(await session.get('/api/health')).status, 'ok');
  for (const path of ['/rubric', '/soat-bai', '/nop-bai', '/so-loai', '/giam-khao', '/ket-qua']) {
    const res = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(15_000) });
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type') ?? '', /^text\/html/, path);
  }
});

test('E2E-01, RULE-01 and RULE-04: weight validation, version lock and team notice', async () => {
  const session = await Session.reset('guided');
  const original = ok(await session.get('/api/session')).rubric;
  await session.act('team', 'b');
  const originalSubmission = ok(await session.get('/api/submission'));
  assert.equal(originalSubmission.rubricVersion, original.version);
  await session.act('organizer');
  const criteria = structuredClone(original.criteria);
  criteria[0].weight--;
  rejected(await session.post('/api/rubric/publish', { criteria }), [400, 422]);
  criteria[0].weight += 2;
  rejected(await session.post('/api/rubric/publish', { criteria }), [400, 422]);
  assert.equal(ok(await session.get('/api/session')).rubric.version, original.version);
  criteria[1].weight--;
  const next = ok(await session.post('/api/rubric/publish', { criteria }));
  assert.equal(next.version, original.version + 1);
  assert.deepEqual(next.criteria.map(entry => entry.weight), criteria.map(entry => entry.weight));
  await session.act('team', 'b');
  assert.ok(ok(await session.get('/api/session')).notice);
  assert.equal(ok(await session.get('/api/submission')).rubricVersion, original.version);
});

test('E2E-01: labelled booklet sample resolves the public rubric and anchors', async () => {
  const session = await Session.reset('fresh');
  await session.act('organizer');
  const source = await session.get('/api/fixtures/booklet');
  assert.equal(source.status, 200);
  assert.equal(Buffer.from(source.payload).subarray(0, 5).toString(), '%PDF-');
  const result = ok(await session.post('/api/rubric/extract', { fixtureId: 'booklet', mode: 'sample' }));
  assert.equal(result.mode, 'sample');
  assert.equal(result.criteria.length, 6);
  const weights = result.criteria.map(criterion => criterion.weight).sort((a, b) => a - b);
  assert.deepEqual(weights, [10, 10, 15, 20, 20, 25]);
  for (const criterion of result.criteria) {
    assert.equal(typeof criterion.inferred, 'boolean');
    assert.ok(criterion.source?.quote, `source for ${criterion.name}`);
    for (const level of ['1', '3', '5']) {
      assert.ok(criterion.levels[level], `level ${level} for ${criterion.name}`);
    }
  }
});

test('ROLE-01 and ROLE-04: private draft and attached PDF isolated by role, team and session', async () => {
  const session = await Session.reset('guided');
  const other = await Session.reset('guided');
  await session.act('team', 'a');
  const draft = ok(await session.post('/api/drafts', { fixtureId: 'a-draft', mode: 'sample' }));
  assert.equal(draft.mode, 'sample');
  assertNoDraftScores(draft);
  const own = ok(await session.get('/api/drafts'));
  assert.equal(own[0]?.id, draft.id);
  const path = `/api/drafts/${draft.id}/file`;
  const attachment = await session.get(path);
  assert.equal(attachment.status, 200);
  assert.equal(Buffer.from(attachment.payload).subarray(0, 5).toString(), '%PDF-');

  for (const [role, id] of [['organizer'], ['judge', 'j1']]) {
    await session.act(role, id);
    rejected(await session.get('/api/drafts'), [403, 404]);
    rejected(await session.get(path), [403, 404]);
  }
  await session.act('team', 'b');
  assert.equal(ok(await session.get('/api/drafts')).length, 0);
  rejected(await session.get(path), [403, 404]);
  await other.act('team', 'a');
  assert.equal(ok(await other.get('/api/drafts')).length, 0);
  rejected(await other.get(path), [403, 404]);
  ok(await other.post('/api/reset', { preset: 'fresh' }));
  await session.act('team', 'a');
  assert.equal(ok(await session.get('/api/drafts'))[0]?.id, draft.id);
});

test('E2E-04 and AI-C: four triage rows and a flagged embedded prompt in the demo sample', async () => {
  const session = await Session.reset('guided');
  await session.act('team', 'a');
  ok(await session.post('/api/submission', formal));
  await session.act('organizer');
  ok(await session.post('/api/phase', { phase: 'closed' }));
  const list = ok(await session.get('/api/triage'));
  assert.equal(list.length, 4);
  const teamB = list.find(row => row.submission.teamId === 'b');
  assert.ok(teamB);
  const assessment = ok(await session.post('/api/triage', {
    submissionId: teamB.submission.id,
    mode: 'sample',
  }));
  assert.equal(assessment.mode, 'sample');
  assert.match(assessment.flags.join(' '), /lệnh|prompt|chèn|instruction|tác động AI|yêu cầu AI cho điểm/i);
  assert.notEqual(assessment.total, 100);
});

test('E2E-03 and RULE-02: validation, submission idempotency, close and late rejection', async () => {
  const session = await Session.reset('guided');
  await session.act('team', 'a');
  rejected(await session.post('/api/submission', { videoUrl: unverifiedVideo, prototypeUrl }), [400, 422]);
  rejected(await session.post('/api/submission', { ...formal, videoUrl: 'invalid' }), [400, 422]);
  rejected(await session.post('/api/submission', { ...formal, prototypeUrl: 'invalid' }), [400, 422]);
  assert.equal(ok(await session.get('/api/submission')), null);
  rejected(await session.post('/api/phase', { phase: 'closed' }), [403, 404]);
  const [created, duplicate] = await Promise.all([
    session.post('/api/submission', formal), session.post('/api/submission', formal),
  ]);
  const entry = ok(created);
  assert.ok(entry.receipt && Number.isFinite(Date.parse(entry.submittedAt)));
  assert.equal(ok(duplicate).receipt, entry.receipt);
  assert.equal(ok(await session.get('/api/submission')).id, entry.id);
  assert.match(entry.flags.join(' '), /thủ công|manual/i);
  await session.act('organizer');
  rejected(await session.post('/api/triage', { submissionId: entry.id, mode: 'sample' }), [403, 409, 422]);
  ok(await session.post('/api/phase', { phase: 'closed' }));
  await session.act('team', 'a');
  rejected(await session.post('/api/submission', { ...formal, prototypeUrl: 'https://example.com/late' }), [403, 409, 422]);
  assert.equal(ok(await session.get('/api/submission')).id, entry.id);
});

test('RULE-02: trusted metadata at exactly 180 seconds permits submission', async () => {
  const session = await Session.reset('guided');
  await session.act('team', 'a');
  const entry = ok(await session.post('/api/submission', verifiedFormal));
  assert.ok(entry.receipt);
  assert.doesNotMatch(entry.flags.join(' '), /quá (180|3 phút)|exceeds|too long/i);
});

test('RULE-03: unreadable, invalid, oversized and over-page-limit PDFs', { skip: !files }, async () => {
  const session = await Session.reset('guided');
  await session.act('team', 'a');
  for (const name of ['empty.pdf', 'damaged.pdf', 'not-pdf.txt', 'two-page-memo.pdf', 'oversized.pdf']) {
    const input = { file: await file(name), videoUrl: unverifiedVideo, prototypeUrl };
    const res = await session.post('/api/submission', input);
    rejected(res, [400, 413, 422]);
    assert.equal(ok(await session.get('/api/submission')), null, name);
  }
});

test('AI-ERR: unavailable live AI returns an error and never silently creates a sample draft',
  { skip: !files || live }, async () => {
    const session = await Session.reset('guided');
    const state = ok(await session.get('/api/session'));
    assert.equal(state.aiEnabled, false, 'Use HUSTLY_QA_LIVE=1 when the live provider is enabled');
    await session.act('team', 'a');
    const input = { file: await file('draft-v2.pdf'), mode: 'live' };
    rejected(await session.post('/api/drafts', input), [503]);
    assert.deepEqual(ok(await session.get('/api/drafts')), []);
  },
);

test('ROLE-03: uploaded official PDF remains separate from sample draft history',
  { skip: !files }, async () => {
    const session = await Session.reset('guided');
    await session.act('team', 'a');
    const draft = ok(await session.post('/api/drafts', { fixtureId: 'a-draft', mode: 'sample' }));
    const official = await file('official.pdf');
    const submission = ok(await session.post('/api/submission', {
      file: official, videoUrl: unverifiedVideo, prototypeUrl,
    }));
    assert.notEqual(submission.id, draft.id);
    assert.match(submission.pages[0].text, /OFFICIAL/);
    assert.match(submission.pages[0].text, /173/);
    assert.match(submission.pages[0].text, /71/);
    assert.doesNotMatch(submission.pages[0].text, /BASELINE|REVISED/);
    await session.act('organizer');
    ok(await session.post('/api/phase', { phase: 'closed' }));
    const route = `/api/submissions/${submission.id}/file`;
    const serialized = await session.get(route);
    assert.equal(serialized.status, 200);
    assert.equal(Buffer.from(serialized.payload).toString('base64'), official.base64);
    assert.equal(JSON.stringify(ok(await session.get('/api/triage'))).includes(draft.id), false);
    rejected(await session.post('/api/triage', { submissionId: submission.id, mode: 'sample' }), [400, 409, 422]);
  },
);

test('ROLE-02 and E2E-05: neutral queue, independent review gate and score boundaries', async () => {
  const session = await Session.reset('guided');
  await session.act('team', 'a');
  const entry = ok(await session.post('/api/submission', formal));
  await session.act('organizer');
  ok(await session.post('/api/phase', { phase: 'closed' }));
  const assessment = ok(await session.post('/api/triage', { submissionId: entry.id, mode: 'sample' }));
  assert.equal(assessment.mode, 'sample');
  await session.act('judge', 'j1');
  const queue = ok(await session.get('/api/queue'));
  assert.deepEqual(queue.map(row => row.teamId), ['a', 'b', 'c', 'd']);
  assertNoPrematureScores(queue);
  const path = `/api/review/${entry.id}`;
  const before = ok(await session.get(path));
  assert.equal(before.assessment, null);
  assert.equal(before.unlocked, false);
  assertNoPrematureScores(before);
  rejected(await session.post(`${path}/reveal`), [403, 409, 422]);
  ok(await session.post(`${path}/independent`, { judgement: 'QA independent human note.' }));
  const after = ok(await session.get(path));
  assert.equal(after.assessment, null);
  assertNoPrematureScores(after);
  const revealed = ok(await session.post(`${path}/reveal`));
  assert.ok(revealed.items.every(item => item.score >= 1 && item.score <= 5));
  const weight = new Map(before.rubric.criteria.map(item => [item.id, item.weight]));
  const sum = revealed.items.reduce((total, item) => total + item.score * weight.get(item.criterionId) / 5, 0);
  assert.ok(Math.abs(revealed.total - sum) < 1e-9);
  const scores = Object.fromEntries([...weight.keys()].map(id => [id, 3]));
  const [first] = weight.keys();
  const rationale = 'QA independent adjustment.';
  for (const score of [0, 6]) {
    rejected(await session.post(`${path}/final`, { scores: { ...scores, [first]: score }, rationale }), [400, 422]);
  }
  for (const score of [1, 5]) {
    ok(await session.post(`${path}/final`, { scores: { ...scores, [first]: score }, rationale }));
  }
  const final = ok(await session.get(path));
  assert.equal(final.review.scores[first], 5);
  assert.equal(final.review.rationale, rationale);
  assert.ok(final.review.history.length > 0);
  await session.act('judge', 'j2');
  const secondJudge = ok(await session.get(path));
  assert.equal(secondJudge.assessment, null);
  assertNoPrematureScores(secondJudge);
});

test('E2E-06 and ROLE-04: incomplete result block, reviewed publish, retry and private delivery', async () => {
  const session = await Session.reset('ready');
  await session.act('team', 'a');
  assert.equal(ok(await session.get('/api/results')), null);
  await session.act('organizer');
  const initial = ok(await session.get('/api/results'));
  assert.equal(initial.rows.length, 4);
  rejected(await session.post('/api/results/publish', { topN: 4 }), [400, 403, 409, 422]);
  for (const row of initial.rows) {
    const feedback = `Independent QA notes for team ${row.teamId}.`;
    const updated = ok(await session.post('/api/results/approve', {
      teamId: row.teamId, feedback, acknowledgeFlags: true,
    }));
    assert.equal(updated.feedback, feedback);
    assert.equal(updated.approved, true);
  }
  const published = ok(await session.post('/api/results/publish', { topN: 4 }));
  const duplicate = ok(await session.post('/api/results/publish', { topN: 4 }));
  assert.equal(duplicate.publishedAt, published.publishedAt);
  assert.ok(Number.isFinite(Date.parse(published.publishedAt)));
  for (const teamId of ['a', 'b']) {
    await session.act('team', teamId);
    const privateResult = ok(await session.get('/api/results'));
    assert.equal(privateResult.row.teamId, teamId);
    assert.equal(privateResult.row.feedback, `Independent QA notes for team ${teamId}.`);
    assert.equal(privateResult.rows, undefined);
  }
  await session.act('judge', 'j1');
  rejected(await session.get('/api/results'), [403, 404]);
});

test('RULE-04: judge divergence is flagged and a cutoff tie requires selection and reason', async () => {
  const session = await Session.reset('guided');
  await session.act('team', 'a');
  ok(await session.post('/api/submission', formal));
  await session.act('organizer');
  ok(await session.post('/api/phase', { phase: 'closed' }));
  for (const judgeId of ['j1', 'j2']) {
    await session.act('judge', judgeId);
    for (const { teamId, submissionId } of ok(await session.get('/api/queue'))) {
      const reviewPath = `/api/review/${submissionId}`;
      const { rubric } = ok(await session.get(reviewPath));
      const score = ['a', 'b'].includes(teamId) && judgeId === 'j1' ? 5 : 3;
      const scores = Object.fromEntries(rubric.criteria.map(criterion => [criterion.id, score]));
      ok(await session.post(`${reviewPath}/independent`, { judgement: 'Independent QA review.' }));
      ok(await session.post(`${reviewPath}/final`, { scores, rationale: 'QA tie case.' }));
    }
  }
  await session.act('organizer');
  const results = ok(await session.get('/api/results'));
  for (const row of results.rows) {
    const expected = ['a', 'b'].includes(row.teamId) ? 80 : 60;
    assert.equal(row.reviewCount, 2);
    assert.equal(row.total, expected);
    if (['a', 'b'].includes(row.teamId)) {
      assert.match(row.flags.join(' '), /lệch|chênh|diverg|disagree/i, `judge divergence for ${row.teamId}`);
    }
    ok(await session.post('/api/results/approve', {
      teamId: row.teamId,
      feedback: 'Reviewed on this independent QA pass.',
      acknowledgeFlags: true,
    }));
  }
  rejected(await session.post('/api/results/publish', { topN: 1 }), [400, 409, 422]);
  rejected(await session.post('/api/results/publish', {
    topN: 1, selectedTeamIds: ['b'],
  }), [400, 409, 422]);
  rejected(await session.post('/api/results/publish', {
    topN: 1, selectedTeamIds: ['c'], tieReason: 'QA: outside tie group',
  }), [400, 409, 422]);
  const published = ok(await session.post('/api/results/publish', {
    topN: 1, selectedTeamIds: ['b'], tieReason: 'QA: organizer decided within tie group',
  }));
  assert.deepEqual(published.rows.filter(row => row.selected).map(row => row.teamId), ['b']);
});

test('AI-A/B/C/D: new PDFs, changed evidence, page validation, final submission and human notes', {
  skip: !files || !live,
  timeout: 480_000,
}, async (context) => {
  const session = await Session.reset('fresh');
  const initial = ok(await session.get('/api/session'));
  assert.equal(initial.aiEnabled, true, 'live AI is not enabled on this build');
  assert.equal(initial.rubric, null);
  await session.act('organizer');
  const extraction = ok(await session.post('/api/rubric/extract', { file: await file('ruby-rubric.pdf'), mode: 'live' }));
  assertLive(extraction, context);
  assert.deepEqual(extraction.criteria.map(criterion => criterion.weight).sort((a, b) => a - b), [10, 10, 15, 20, 20, 25]);
  assert.ok(extraction.criteria.every(criterion =>
    criterion.source?.page === 2 && ['1', '3', '5'].every(level => criterion.levels[level])));
  const rubric = ok(await session.post('/api/rubric/publish', { criteria: extraction.criteria }));
  assert.deepEqual(rubric.criteria.map(item => item.id), extraction.criteria.map(item => item.id));

  await session.act('team', 'a');
  const draft1 = ok(await session.post('/api/drafts', { file: await file('draft-v1.pdf'), mode: 'live' }));
  assertLive(draft1, context);
  assertNoDraftScores(draft1);
  assert.deepEqual(new Set(draft1.items.map(item => item.criterionId)), new Set(rubric.criteria.map(item => item.id)));
  assert.match(JSON.stringify(draft1.items), /anecdotal|timed|số liệu|định lượng|đo lường/i);
  const draft2 = ok(await session.post('/api/drafts', { file: await file('draft-v2.pdf'), mode: 'live' }));
  assertLive(draft2, context);
  assertNoDraftScores(draft2);
  assertCitations(draft2.items, draft2.pages);
  const draftReport = JSON.stringify(draft2.items);
  assert.match(draftReport, /151/);
  assert.match(draftReport, /59/);
  assert.match(draftReport, /three participants|ba (người|thành viên)|3 (người|thành viên)/i);
  const supplementalSources = {
    videoTranscript: 'At 00:42, the moderator switched to a keyboard-only trial. Three participants reached the contest filters without using a mouse.',
    prototypeText: 'The fixture rejects a closed deadline on the review screen. All 12 seeded expired competitions were hidden in the filter verification.',
  };
  const submitted = ok(await session.post('/api/submission', {
    file: await file('official.pdf'), videoUrl: unverifiedVideo, prototypeUrl, supplementalSources,
  }));
  assert.equal(submitted.rubricVersion, rubric.version);
  assert.deepEqual(submitted.supplementalSources, supplementalSources);
  const path = `/api/review/${submitted.id}`;

  await session.act('organizer');
  ok(await session.post('/api/phase', { phase: 'closed' }));
  const assessment = ok(await session.post('/api/triage', { submissionId: submitted.id, mode: 'live' }));
  assertLive(assessment, context);
  assertCitations(assessment.items, submitted.pages, supplementalSources);
  const assessmentCitations = assessment.items.flatMap(item => item.evidence);
  assert.ok(assessmentCitations.some(ref => ref.page === 1), 'expected a citation to the official PDF');
  assert.ok(assessmentCitations.some(ref => Object.hasOwn(supplementalSources, ref.source)),
    'expected distinct official evidence from at least one additional source');
  const fullAssessment = JSON.stringify(assessment.items);
  assert.match(fullAssessment, /173/);
  assert.match(fullAssessment, /71/);
  assert.doesNotMatch(fullAssessment, /BASELINE|REVISED|Median\s*\|\s*151/);

  for (const judgeId of ['j1', 'j2']) {
    await session.act('judge', judgeId);
    const beforeReview = ok(await session.get(path));
    assert.equal(beforeReview.rubric.version, rubric.version);
    assertNoPrematureScores(beforeReview);
    const independent = 'The fixed task order and three participants require a larger randomized trial.';
    ok(await session.post(`${path}/independent`, { judgement: independent }));
    const revealed = ok(await session.post(`${path}/reveal`, {}));
    assert.deepEqual(revealed.items, assessment.items);
    const scores = Object.fromEntries(rubric.criteria.map(item => [item.id, 2]));
    ok(await session.post(`${path}/final`, { scores, rationale: independent }));
  }
  await session.act('organizer');
  const feedback = ok(await session.post('/api/results/draft', { teamId: 'a', mode: 'live' }));
  assertLive(feedback, context);
  assert.match(feedback.feedback, /three|ba người|3 người|thứ tự|cỡ mẫu|ngẫu nhiên|mẫu thử/i);
  ok(await session.post('/api/results/approve', { teamId: 'a', feedback: feedback.feedback, acknowledgeFlags: true }));
  const published = ok(await session.post('/api/results/publish', { topN: 1 }));
  assert.equal(published.rows.length, 1);
  assert.equal(published.rows[0].total, 40, 'result uses both human scores');
  await session.act('team', 'a');
  const delivered = ok(await session.get('/api/results'));
  assert.equal(delivered.row.teamId, 'a');
  assert.equal(delivered.row.feedback, feedback.feedback);
});
