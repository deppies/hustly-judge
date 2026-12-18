import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { isAiEnabled, runAi } from './ai.mjs'
import { loadFixture, readPdf } from './pdf.mjs'
import {
  buildAssessment, currentResults, currentRubric, demo, exposeReview, exposeSubmission,
  findSubmission, judgeSummaries, makeState, publicSession, resultRows, rubricFor, submissionFlags, submissionPhase
} from './state.mjs'
import {
  cleanText, httpsLink, requireCondition, validateDeadline, validateScores, validateVideoSeconds
} from './rules.mjs'

const { teams, fixtures } = demo
const ROLES = ['organizer', 'judge', 'team']
const TEAM_IDS = teams.map(team => team.id)
const JUDGE_IDS = ['j1', 'j2']
const DRAFT_LIMIT = 4
const AI_GLOBAL_DAILY_LIMIT = 60
const AI_SESSION_DAILY_LIMIT = 20

const now = () => new Date().toISOString()
const own = (object, key) => Object.hasOwn(object, key)
const contents = document => Buffer.from(document.base64, 'base64')

async function documentFrom(input, allowedFixtures, maxPages) {
  requireCondition(Boolean(input.file) !== Boolean(input.fixtureId), 'FILE_REQUIRED', 'Chọn một PDF hoặc tệp mẫu.')
  if (input.fixtureId) {
    requireCondition(allowedFixtures.includes(input.fixtureId), 'INVALID_FIXTURE', 'Tệp mẫu không dùng được ở bước này.')
    return loadFixture(input.fixtureId)
  }
  return readPdf(input.file, { maxPages })
}

function supplementalSourcesFrom(input) {
  if (input === undefined) return undefined
  requireCondition(input && typeof input === 'object' && !Array.isArray(input) &&
    Object.keys(input).every(key => key === 'videoTranscript' || key === 'prototypeText'),
  'INVALID_SOURCES', 'Nguồn bổ sung chỉ gồm lời thoại video và mô tả prototype.')

  const sources = {}
  for (const [key, label] of [['videoTranscript', 'Lời thoại video'], ['prototypeText', 'Mô tả prototype']]) {
    if (!own(input, key)) continue
    requireCondition(typeof input[key] === 'string', 'INVALID_TEXT', `${label} phải là văn bản.`)
    const text = cleanText(input[key], 4_000, label, { required: false })
    if (text) sources[key] = text
  }
  return Object.keys(sources).length ? sources : undefined
}

function criterionFrom(item) {
  requireCondition(item && typeof item === 'object', 'INVALID_CRITERION', 'Tiêu chí không hợp lệ.')
  const id = cleanText(item.id, 64, 'Mã tiêu chí')
  requireCondition(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id) && id !== 'constructor', 'INVALID_CRITERION', 'Mã tiêu chí chứa ký tự không hợp lệ.')
  const name = cleanText(item.name, 100, 'Tên tiêu chí')
  const weight = item.weight
  requireCondition(Number.isInteger(weight) && weight > 0 && weight <= 100, 'INVALID_WEIGHT', 'Trọng số phải là số nguyên dương, không vượt 100%.')
  const description = cleanText(item.description, 2_000, 'Mô tả', { required: false })
  const levels = Object.fromEntries(['1', '3', '5'].map(level => [level, cleanText(item.levels?.[level], 1_000, `Mô tả mức ${level}`)]))
  const criterion = { id, name, weight, description, levels, inferred: Boolean(item.inferred) }
  if (item.source) {
    const page = item.source.page ?? undefined
    requireCondition(page === undefined || (Number.isInteger(page) && page >= 1 && page <= 20), 'INVALID_PAGE', 'Trang nguồn không hợp lệ.')
    criterion.source = { page, quote: cleanText(item.source.quote, 1_000, 'Trích nguồn') }
  }
  return criterion
}

function validCriteria(items) {
  requireCondition(Array.isArray(items) && items.length > 0 && items.length <= 12, 'INVALID_CRITERIA', 'Rubric cần từ 1 đến 12 tiêu chí.')
  const criteria = items.map(criterionFrom)
  requireCondition(new Set(criteria.map(item => item.id)).size === criteria.length, 'DUPLICATE_CRITERION', 'Mã tiêu chí không được trùng.')
  requireCondition(new Set(criteria.map(item => item.name.toLocaleLowerCase('vi'))).size === criteria.length, 'DUPLICATE_CRITERION', 'Tên tiêu chí không được trùng.')
  requireCondition(criteria.reduce((sum, item) => sum + item.weight, 0) === 100, 'INVALID_WEIGHT_SUM', 'Tổng trọng số phải bằng 100%.')
  return criteria
}

function exposeDraft(draft) {
  const { id, name, at, pages, mode, items, issues, meta } = draft
  return { id, name, at, pages, mode, items, issues, meta }
}

function rankSelection(rows, topN, selected, tieReason) {
  requireCondition(Number.isInteger(topN) && topN > 0 && topN <= rows.length, 'INVALID_TOP_N', 'Số đội được chọn không hợp lệ.')
  const cutoff = rows[topN - 1].total
  const above = rows.filter(row => row.total > cutoff).map(row => row.teamId)
  const tied = rows.filter(row => row.total === cutoff).map(row => row.teamId)
  const tieAtCutoff = tied.length > topN - above.length
  if (!tieAtCutoff) {
    const ids = [...above, ...tied]
    requireCondition(selected === undefined || (
      Array.isArray(selected) && selected.length === ids.length &&
      ids.every(id => selected.includes(id))
    ), 'INVALID_SELECTION', 'Đội được chọn phải theo điểm cuối đã xác nhận.')
    return { selected: ids }
  }
  requireCondition(Array.isArray(selected) && selected.length === topN && new Set(selected).size === topN &&
    above.every(id => selected.includes(id)) && selected.every(id => above.includes(id) || tied.includes(id)),
  'TIE_REQUIRES_SELECTION', 'Hãy chỉ định đủ đội phía trên ngưỡng và chọn trong nhóm đồng điểm.', 409)
  return { selected, reason: cleanText(tieReason, 1500, 'Lý do xử lý đồng điểm') }
}

export async function workflow(context, method, path, input) {
  const { store, id, state, persist, runtime } = context
  const actor = state.actor
  const role = (...allowed) => requireCondition(allowed.includes(actor.role), 'FORBIDDEN', 'Vai hiện tại không có quyền truy cập.', 403)
  const closed = () => requireCondition(submissionPhase(state) === 'closed', 'BEFORE_DEADLINE', 'Luồng này mở sau hạn nộp bài.', 409)
  const unpublished = () => requireCondition(!state.publication, 'ALREADY_PUBLISHED', 'Kết quả đã công bố và đã được chốt.', 409)
  const official = () => {
    role('judge')
    closed()
  }
  const team = () => {
    role('team')
    return actor.teamId
  }
  async function ai(task, payload, fixtureId, version, teamId = 'competition') {
    requireCondition(input.mode === 'live' || input.mode === 'sample', 'INVALID_MODE', 'Chọn chế độ AI trực tiếp hoặc dữ liệu mẫu.')
    const scopeKey = task === 'draft' ? `draft:${actor.teamId}` : 'staff'
    const configuredDailyLimit = Number(runtime.ai?.dailyLimit ?? process.env.AI_DAILY_LIMIT)
    const dailyLimit = Number.isSafeInteger(configuredDailyLimit) && configuredDailyLimit > 0 ?
      Math.min(500, configuredDailyLimit) : AI_GLOBAL_DAILY_LIMIT
    const reserveAttempt = async () => {
      requireCondition(await store.reserveDaily(`ai:${id}:${scopeKey}`, task === 'draft' ? DRAFT_LIMIT : AI_SESSION_DAILY_LIMIT),
        'AI_QUOTA', 'Đã dùng hết lượt AI trực tiếp trong ngày.', 429)
      requireCondition(await store.reserveDaily('ai:global', dailyLimit),
        'AI_GLOBAL_QUOTA', 'Demo đã đạt giới hạn AI trong ngày. Hãy thử lại vào ngày mai.', 429)
      if (runtime.ai?.reserveAttempt) await runtime.ai.reserveAttempt()
    }
    if (input.mode === 'live') requireCondition(runtime.ai?.apiKey || isAiEnabled(), 'AI_UNAVAILABLE',
      'Môi trường này chưa cấu hình AI trực tiếp. Có thể thử với tệp mẫu.', 503)
    const generation = state.generation ?? 'original'
    return runAi(task, payload, {
      ...runtime.ai, scope: `${id}:${generation}:${teamId}:${version ?? 'rubric'}`, mode: input.mode, fixtureId, reserveAttempt,
      sharedCache: store.aiCache?.(id, generation)
    })
  }

  if (path === '/api/session' && method === 'GET') return publicSession(state, runtime)
  if (path === '/api/actor' && method === 'POST') {
    const { role: nextRole, teamId = actor.teamId, judgeId = actor.judgeId } = input
    requireCondition(ROLES.includes(nextRole) && TEAM_IDS.includes(teamId) && JUDGE_IDS.includes(judgeId),
      'INVALID_ACTOR', 'Vai, đội hoặc giám khảo không hợp lệ.')
    state.actor = { role: nextRole, teamId, judgeId }
    await persist()
    return state.actor
  }
  if (path === '/api/reset' && method === 'POST') {
    const fresh = await makeState(input.preset)
    await persist({ state: fresh, reset: true })
    return publicSession(fresh, runtime)
  }
  if (path === '/api/phase' && method === 'POST') {
    role('organizer')
    requireCondition(input.phase === 'closed', 'INVALID_PHASE', 'Chỉ có thể đóng vòng nộp bài.')
    if (state.phase !== 'closed') {
      state.phase = 'closed'
      state.deadline = now()
      await persist()
    }
    return { phase: state.phase }
  }
  if (path === '/api/rubric/extract' && method === 'POST') {
    role('organizer')
    const text = cleanText(input.text, 20_000, 'Văn bản rubric', { required: false })
    requireCondition(Number(Boolean(text)) + Number(Boolean(input.file)) + Number(Boolean(input.fixtureId)) === 1,
      'RUBRIC_SOURCE_REQUIRED', 'Chọn đúng một nguồn rubric.')
    const payload = text ? { text } : { pages: (await documentFrom(input, ['booklet'], 20)).pages }
    return ai('rubric', payload, input.fixtureId)
  }
  if (path === '/api/rubric/publish' && method === 'POST') {
    role('organizer')
    unpublished()
    requireCondition(state.rubrics.length < 20, 'RUBRIC_LIMIT', 'Phiên demo đã có tối đa 20 phiên bản rubric.', 409)
    const criteria = validCriteria(input.criteria)
    const version = (currentRubric(state)?.version ?? 0) + 1
    const rubric = { version, criteria, publishedAt: now() }
    state.rubrics.push(rubric)
    state.notice = `BTC đã công bố rubric phiên bản ${version}. Các bài đã nộp giữ nguyên phiên bản lúc chốt.`
    await persist()
    return rubric
  }

  if (path === '/api/drafts' && method === 'GET') return (state.drafts[team()] ?? []).map(exposeDraft)
  if (path === '/api/drafts' && method === 'POST') {
    const teamId = team()
    validateDeadline(state.deadline, state.phase)
    const rubric = currentRubric(state)
    requireCondition(rubric, 'RUBRIC_REQUIRED', 'BTC chưa công bố rubric.', 409)
    const document = await documentFrom(input, teamId === 'a' ? ['a-draft', 'a-revised'] : [], 1)
    const documentId = randomUUID()
    const data = await ai('draft', { criteria: rubric.criteria, pages: document.pages }, input.fixtureId, rubric.version, teamId)
    const draft = { ...data, id: documentId, name: document.name, at: now(), pages: document.pages, fixtureId: input.fixtureId }
    const previous = state.drafts[teamId] ?? []
    state.drafts[teamId] = [draft, ...previous].slice(0, DRAFT_LIMIT)
    await persist({
      addFiles: input.fixtureId ? [] : [{ id: draft.id, bytes: contents(document) }],
      removeFiles: previous.slice(DRAFT_LIMIT - 1).map(item => item.id)
    })
    return exposeDraft(draft)
  }
  if (path === '/api/submission' && method === 'GET') {
    const submission = state.submissions[team()]
    return submission ? exposeSubmission(state, submission) : null
  }
  if (path === '/api/submission' && method === 'POST') {
    const teamId = team()
    const rubric = currentRubric(state)
    requireCondition(rubric, 'RUBRIC_REQUIRED', 'BTC chưa công bố rubric.', 409)
    const videoUrl = httpsLink(input.videoUrl, 'Link video')
    const prototypeUrl = httpsLink(input.prototypeUrl, 'Link prototype')
    const supplementalSources = supplementalSourcesFrom(input.supplementalSources)
    const existing = state.submissions[teamId]
    if (!existing) validateDeadline(state.deadline, state.phase)
    const document = await documentFrom(input, teamId === 'a' ? ['a-final'] : [], 1)
    const bytes = contents(document)
    const signatureParts = [videoUrl, prototypeUrl]
    if (supplementalSources) signatureParts.push(supplementalSources)
    const signature = createHash('sha256').update(bytes).update('\u0000').update(JSON.stringify(signatureParts)).digest('hex')
    if (existing) {
      requireCondition(existing.signature === signature, 'ALREADY_SUBMITTED', 'Đội đã có bài nộp chính thức.', 409)
      return exposeSubmission(state, existing)
    }
    const source = fixtures[input.fixtureId]
    if (source?.videoUrl && videoUrl === new URL(source.videoUrl).href) validateVideoSeconds(source.videoSeconds)
    validateDeadline(state.deadline, state.phase)
    const submission = {
      id: randomUUID(),
      teamId,
      rubricVersion: rubric.version,
      receipt: `HJ-${randomUUID().slice(0, 12).replace('-', '').toUpperCase()}`,
      submittedAt: now(),
      name: document.name,
      pages: document.pages,
      videoUrl,
      prototypeUrl,
      ...(supplementalSources && { supplementalSources }),
      flags: [],
      fixtureId: input.fixtureId,
      signature
    }
    state.submissions[teamId] = submission
    await persist({ addFiles: input.fixtureId ? [] : [{ id: submission.id, bytes }] })
    return exposeSubmission(state, submission)
  }

  const draftFile = /^\/api\/drafts\/([a-z0-9-]+)\/file$/.exec(path)
  if (draftFile && method === 'GET') {
    const document = state.drafts[team()]?.find(draft => draft.id === draftFile[1])
    requireCondition(document, 'FILE_NOT_FOUND', 'Không tìm thấy tài liệu.', 404)
    return getFile(store, id, document)
  }
  const submissionFile = /^\/api\/submissions\/([a-z0-9-]+)\/file$/.exec(path)
  if (submissionFile && method === 'GET') {
    const document = findSubmission(state, submissionFile[1])
    if (actor.role === 'team') requireCondition(actor.teamId === document.teamId, 'FORBIDDEN', 'Bạn không thể tải tài liệu của đội này.', 403)
    else closed()
    return getFile(store, id, document)
  }

  if (path === '/api/triage' && method === 'GET') {
    role('organizer')
    return teams.flatMap(({ id: teamId }) => {
      const submission = state.submissions[teamId]
      if (!submission) return []
      const record = submissionPhase(state) === 'closed' ? state.assessments[submission.id] : null
      return [{
        submission: exposeSubmission(state, submission, false),
        assessment: record?.assessment ?? null,
        status: record?.status ?? 'pending',
        error: record?.error
      }]
    })
  }
  if (path === '/api/triage' && method === 'POST') {
    role('organizer')
    closed()
    unpublished()
    const submission = findSubmission(state, input.submissionId)
    const { supplementalSources } = submission
    requireCondition(!supplementalSources || input.mode !== 'sample', 'SAMPLE_MISMATCH',
      'Bài có nguồn bổ sung cần dùng chế độ AI trực tiếp.', 422)
    const rubric = rubricFor(state, submission)
    const existing = state.assessments[submission.id]
    if (existing?.status === 'done' && existing.assessment.mode === input.mode) return existing.assessment
    requireCondition(existing?.status !== 'running' || Date.now() - existing.startedAt > 120_000, 'ASSESSMENT_RUNNING', 'AI đang xử lý bài này.', 409)
    state.assessments[submission.id] = { status: 'running', startedAt: Date.now() }
    await persist()
    let assessment
    try {
      const payload = { criteria: rubric.criteria, pages: submission.pages, ...(supplementalSources && { supplementalSources }) }
      const generated = await ai('assessment', payload, submission.fixtureId, rubric.version, submission.teamId)
      assessment = buildAssessment(rubric.criteria, generated, submissionFlags(state, submission))
    } catch (error) {
      state.assessments[submission.id] = { status: 'error', error: error.status ? error.message : 'Không xử lý được bài nộp. Hãy thử lại.' }
      await persist()
      throw error
    }
    state.assessments[submission.id] = { status: 'done', assessment }
    await persist()
    return assessment
  }
  if (path === '/api/queue' && method === 'GET') {
    official()
    return teams.flatMap(({ id: teamId }) => {
      const submission = state.submissions[teamId]
      return submission ? [{
        submissionId: submission.id,
        teamId,
        reviewed: Boolean(state.reviews[submission.id]?.[actor.judgeId]?.judgement)
      }] : []
    })
  }
  const reviewPath = /^\/api\/review\/([a-z0-9-]+)(?:\/(independent|reveal|final))?$/.exec(path)
  if (reviewPath) {
    official()
    const submission = findSubmission(state, reviewPath[1])
    const rubric = rubricFor(state, submission)
    const review = state.reviews[submission.id]?.[actor.judgeId]
    const assessment = state.assessments[submission.id]?.assessment ?? null
    if (method === 'GET' && !reviewPath[2]) {
      const unlocked = Boolean(review?.judgement && !review.seeded && review.revealed)
      const evidence = rubric.criteria.map(({ id: criterionId }) => {
        const item = assessment?.items.find(candidate => candidate.criterionId === criterionId)
        const hasEvidence = Boolean(item?.evidence?.length)
        return {
          criterionId,
          evidence: item?.evidence ?? [],
          gap: !assessment ? 'Chưa trích dẫn chứng cứ.' :
            (unlocked && item?.gap) || (!hasEvidence ? 'Chưa có đoạn trích đã xác minh cho tiêu chí này.' : '')
        }
      })
      return {
        submission: exposeSubmission(state, submission), rubric, review: exposeReview(review), evidence, unlocked,
        assessment: unlocked ? assessment : null,
        warnings: review?.scores ? judgeSummaries(state, submission).flags : []
      }
    }
    if (method === 'POST') {
      unpublished()
      state.reviews[submission.id] ??= {}
      if (reviewPath[2] === 'independent') {
        const judgement = cleanText(input.judgement, 4_000, 'Nhận định độc lập')
        // Seed reviews demonstrate the other role's previously saved opinions, while the current judge can replace their simulated review.
        requireCondition(!review || review.seeded || review.judgement === judgement, 'ALREADY_INDEPENDENT', 'Nhận định ban đầu đã được lưu.', 409)
        if (!review || review.seeded) {
          state.reviews[submission.id][actor.judgeId] = { judgement, savedAt: now(), history: [] }
          delete state.feedback[submission.teamId]
          await persist()
        }
        return exposeReview(state.reviews[submission.id][actor.judgeId])
      }
      requireCondition(review?.judgement && !review.seeded, 'JUDGEMENT_REQUIRED', 'Hãy lưu nhận định độc lập trước.', 409)
      if (reviewPath[2] === 'reveal') {
        requireCondition(assessment, 'ASSESSMENT_REQUIRED', 'Bài này chưa được AI sơ loại.', 409)
        if (!review.revealed) {
          review.revealed = true
          await persist()
        }
        return assessment
      }
      if (reviewPath[2] === 'final') {
        const scores = validateScores(rubric.criteria, input.scores)
        const rationale = cleanText(input.rationale, 4_000, 'Giải trình điểm cuối')
        if (review.rationale === rationale && JSON.stringify(review.scores) === JSON.stringify(scores)) return exposeReview(review)
        requireCondition((review.history?.length ?? 0) < 20, 'REVIEW_HISTORY_LIMIT', 'Phiên này đã đạt giới hạn chỉnh điểm.', 409)
        if (review.scores) {
          review.history ??= []
          review.history.push({ scores: review.scores, rationale: review.rationale, savedAt: review.savedAt })
        }
        Object.assign(review, { scores, rationale, savedAt: now(), seeded: false })
        delete state.feedback[submission.teamId]
        await persist()
        return exposeReview(review)
      }
    }
  }

  if (path === '/api/results' && method === 'GET') {
    role('organizer', 'team')
    if (actor.role === 'organizer') return currentResults(state)
    const row = state.publication?.rows.find(item => item.teamId === actor.teamId)
    return row ? { publishedAt: state.publication.publishedAt, row } : null
  }
  if ((path === '/api/results/draft' || path === '/api/results/approve') && method === 'POST') {
    role('organizer')
    closed()
    unpublished()
    requireCondition(TEAM_IDS.includes(input.teamId) && own(state.submissions, input.teamId), 'TEAM_NOT_FOUND', 'Đội chưa có bài nộp.', 404)
    const submission = state.submissions[input.teamId]
    const { total, reviews } = judgeSummaries(state, submission)
    requireCondition(total != null, 'REVIEWS_REQUIRED', 'Cần đủ hai giám khảo chốt điểm.', 409)
    if (path === '/api/results/draft') {
      const rubric = rubricFor(state, submission)
      const generated = await ai('feedback', {
        teamId: submission.teamId, total,
        scores: Object.fromEntries(rubric.criteria.map(criterion =>
          [criterion.id, reviews.reduce((sum, review) => sum + review.scores[criterion.id], 0) / reviews.length])),
        notes: reviews.map(review => review.rationale)
      }, submission.fixtureId, rubric.version, submission.teamId)
      state.feedback[input.teamId] = { text: generated.feedback, approved: false, acknowledged: false }
      await persist()
      return generated
    }
    const text = cleanText(input.feedback, 6_000, 'Nhận xét gửi đội')
    const preview = currentResults(state)
    const approvalTopN = input.topN ?? preview.topN
    requireCondition(Number.isInteger(approvalTopN) && approvalTopN >= 1 && approvalTopN <= preview.rows.length,
      'INVALID_TOP_N', 'Số đội được chọn không hợp lệ.')
    const row = resultRows(state, approvalTopN).find(item => item.teamId === input.teamId)
    const acknowledged = input.acknowledgeFlags === true
    requireCondition(!row.flags.length || acknowledged, 'FLAGS_REQUIRE_REVIEW', 'Hãy xác nhận đã xem các cờ cần kiểm tra.', 409)
    state.feedback[input.teamId] = { text, approved: true, acknowledged }
    await persist()
    return currentResults(state).rows.find(item => item.teamId === input.teamId)
  }
  if (path === '/api/results/publish' && method === 'POST') {
    role('organizer')
    closed()
    if (state.publication) return state.publication
    const rows = resultRows(state, input.topN)
    requireCondition(rows.length && rows.every(row => row.total != null && row.approved), 'RESULTS_NOT_READY', 'Mỗi bài nộp cần đủ điểm cuối và nhận xét đã duyệt.', 409)
    requireCondition(rows.every(row => !row.flags.length || state.feedback[row.teamId]?.acknowledged), 'FLAGS_REQUIRE_REVIEW',
      'Hãy duyệt các cảnh báo trước khi công bố.', 409)
    const { selected, reason } = rankSelection(rows, input.topN, input.selectedTeamIds, input.tieReason)
    state.publication = {
      topN: input.topN, publishedAt: now(),
      rows: rows.map(row => ({ ...row, selected: selected.includes(row.teamId) })),
      ...(reason && { tieReason: reason })
    }
    await persist()
    return state.publication
  }
  requireCondition(false, 'NOT_FOUND', 'Không tìm thấy đường dẫn.', 404)
}

export async function getFile(store, sessionId, document) {
  const bytes = document.fixtureId ? contents(await loadFixture(document.fixtureId)) : await store.file(sessionId, document.id)
  requireCondition(bytes, 'FILE_NOT_FOUND', 'Không tìm thấy tài liệu.', 404)
  return { file: bytes, name: document.name }
}

export async function sampleFile(fixtureId) {
  requireCondition(own(fixtures, fixtureId), 'FILE_NOT_FOUND', 'Không tìm thấy tài liệu mẫu.', 404)
  const document = await loadFixture(fixtureId)
  return { file: contents(document), name: document.name }
}
