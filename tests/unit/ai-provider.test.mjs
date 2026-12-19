import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runAi, validateAiOutput } from '../../server/ai.mjs';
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

test('Gemini sends native structured requests and still checks citations against supplemental sources', async (t) => {
  const input = {
    criteria: [{ id: 'impact' }],
    pages: [{ page: 1, text: 'The PDF describes the baseline.' }],
    supplementalSources: { videoTranscript: 'The second pilot enrolled twelve teams.' },
  };
  const output = {
    items: [{
      criterionId: 'impact',
      evidence: [],
      gap: 'Cần nhóm đối chứng.', score: 4, reason: 'Mô tả thử nghiệm có số liệu.',
    }],
    flags: [],
    supplementalEvidence: [{ criterionId: 'impact', id: 2 }],
  };
  const fetchGemini = t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
    assert.equal(options.headers['x-goog-api-key'], mockApiKey);
    assert.equal(options.headers.authorization, undefined);
    assert.equal(options.redirect, 'manual');
    const request = JSON.parse(options.body);
    assert.match(request.systemInstruction.parts[0].text, /do đội cung cấp/u);
    assert.deepEqual(JSON.parse(request.contents[0].parts[0].text), {
      criteria: input.criteria,
      comparisonTables: [],
      evidenceChoices: [
        { id: 1, page: 1, source: null, quote: input.pages[0].text },
      ],
      supplementalChoices: [
        { id: 2, page: null, source: 'videoTranscript', quote: input.supplementalSources.videoTranscript },
      ],
    });
    assert.equal(request.generationConfig.responseFormat.text.mimeType, 'APPLICATION_JSON');
    assert.equal(request.generationConfig.responseFormat.text.schema.type, 'object');
    return Response.json({
      candidates: [{ content: { parts: [{ thought: true, text: 'ignored' }, { text: JSON.stringify(output) }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 2 },
      modelVersion: 'gemini-test',
    });
  });
  const options = { geminiKey: mockApiKey, geminiModel: 'gemini-test', reserveAttempt: () => {} };
  const result = await runAi('assessment', input, { ...options, scope: 'gemini-citations-accepted' });
  assert.deepEqual(result.items[0].evidence, [{ source: 'videoTranscript', quote: input.supplementalSources.videoTranscript }]);
  assert.equal(result.meta.inputTokens, 10);
  assert.equal(result.meta.outputTokens, 6);
  output.supplementalEvidence[0].id = 99;
  await assert.rejects(runAi('assessment', input, { ...options, scope: 'gemini-citations-rejected' }), { code: 'AI_CITATION' });
  assert.equal(fetchGemini.mock.callCount(), 3);
  const repaired = JSON.parse(fetchGemini.mock.calls[2].arguments[1].body);
  assert.match(repaired.systemInstruction.parts[0].text, /id không tồn tại/u);
});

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

test('the API rejects and does not persist a generated score or rank prediction', async (t) => {
  const result = draftOutput();
  result.items[0].suggestion = 'Bài của đội đạt bốn trên năm và sẽ đứng đầu bảng.';
  const provider = mockProvider(t, () => completion(JSON.stringify(result)));
  const api = await makeSession(t);

  await expectFailure(api, await draft(api), 502, 'AI_DRAFT_SCORE');
  assert.equal(provider.mock.callCount(), 1);
});

test('the API rejects and does not persist labeled outcomes or a predicted runner-up', async (t) => {
  const opinions = ['Dự đoán: Giải nhất.', 'Xác suất: 80%.', 'Xếp hạng: Top 3.', 'Đội có thể về nhì.'];
  const provider = mockProvider(t, () => {
    const result = draftOutput();
    result.items[0].suggestion = opinions.shift();
    return completion(JSON.stringify(result));
  });
  const api = await makeSession(t);

  for (const opinion of [...opinions]) {
    const response = await draft(api);
    assert.equal(response.status, 502, opinion);
    await expectFailure(api, response, 502, 'AI_DRAFT_SCORE');
  }
  assert.equal(provider.mock.callCount(), 4);
});

test('generated gaps, questions, suggestions and issue notes cannot carry judging outcomes', () => {
  const input = { criteria: demo.criteria, pages: [] };
  const cases = [
    ['suggestion', 'Bài hiện có thể đạt 4 trên 5 cho Tính thực tế.'],
    ['gap', 'Căn cứ hiện có của đội chỉ đủ mức 3.'],
    ['question', 'Nếu thêm số liệu, đội sẽ được năm điểm không?'],
    ['issues', 'Đội nhiều khả năng vào top 3.'],
    ['gap', 'Bài có 70% cơ hội vào vòng chung kết.'],
    ['suggestion', 'Thêm thử nghiệm và đội có thể giành giải nhất.'],
    ['gap', 'Xếp hạng dự kiến: thứ hai.'],
    ['question', 'This submission would get four out of five.'],
    ['suggestion', 'The team will win first prize.'],
    ['suggestion', 'Chấm 4/5.'],
    ['gap', 'Giải dự kiến – Á quân.'],
    ['issues', 'Khả năng giành giải khoảng 80%.'],
    ['gap', 'Khả năng về nhì – 80%.'],
    ['gap', 'Điểm gợi ý = bốn trên năm.'],
    ['question', 'Liệu bài này có thể đứng nhất không?'],
    ['gap', 'Dự kiến đứng hạng nhì.'],
    ['suggestion', 'Đội sẽ xếp thứ ba.'],
    ['suggestion', 'Đội có lẽ là á quân.'],
    ['gap', 'Dự đoán – Quán quân.'],
  ];
  for (const [field, opinion] of cases) {
    const result = draftOutput();
    if (field === 'issues') result.issues.push(opinion);
    else result.items[0][field] = opinion;
    assert.throws(() => validateAiOutput('draft', result, input), { code: 'AI_DRAFT_SCORE' }, opinion);
  }
});

test('the API preserves pilot ratios, numerical measurements and rubric coaching', async (t) => {
  const quote = 'Nhóm thử 5 sinh viên | 7,4 | 3,1';
  const result = draftOutput([{ page: 1, quote }]);
  result.items[0].gap = '8/10 người hoàn thành tác vụ trong 38 giây. Cần kiểm tra tính đại diện của mẫu.';
  result.items[0].question = 'Nhóm đo xác suất lỗi ra sao khi 4 trên 5 người cùng dùng bộ lọc?';
  result.items[0].suggestion = 'Để đáp ứng mô tả mức 5 của rubric, hãy thử trên ít nhất hai nhóm độc lập. Nêu 3 điểm cần kiểm tra.';
  result.items[1].gap = 'Tỷ lệ hoàn thành đạt 4/5 lượt thử. Chênh lệch đạt 2 điểm phần trăm.';
  result.items[1].question = 'Xác suất lỗi: 20% ở mẫu hiện tại. Có thể chạy lại phép thử khi đội về ba giờ chiều không?';
  result.items[1].suggestion = 'Chấm 4/5 hồ sơ trong thử nghiệm đối chứng, rồi báo cáo tỷ lệ lỗi.';
  result.issues.push('Bổ sung cách xếp hạng các phương án trong thử nghiệm.');
  const provider = mockProvider(t, () => completion(JSON.stringify(result)));
  t.mock.method(console, 'info', () => {});
  const api = await makeSession(t);

  const response = await draft(api);
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.deepEqual(data.items, result.items);
  assert.deepEqual(data.issues, result.issues);
  assert.equal(provider.mock.callCount(), 1);
});
