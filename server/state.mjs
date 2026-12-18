import { randomUUID } from 'node:crypto'
import mockData from '../mock-data.json' with { type: 'json' }
import { isAiEnabled, runAi } from './ai.mjs'
import { loadFixture } from './pdf.mjs'
import {
  CUTOFF_MARGIN, JUDGE_GAP, hasInstruction, requireCondition, similarMemos, validateScores, weightedTotal
} from './rules.mjs'

export const demo = mockData
const { competition, teams, criteria, fixtures } = demo
const JUDGES = ['j1', 'j2']

export function currentRubric(state) {
  return state.rubrics.at(-1) ?? null
}

export function rubricFor(state, submission) {
  return state.rubrics.find(rubric => rubric.version === submission.rubricVersion)
}

export function submissionPhase(state) {
  return state.phase === 'closed' || Date.now() >= Date.parse(state.deadline) ? 'closed' : 'open'
}

export function publicSession(state, runtime = {}) {
  return {
    actor: state.actor,
    competitionId: competition.id,
    competitionName: competition.name,
    phase: submissionPhase(state),
    deadline: state.deadline,
    teams,
    rubric: currentRubric(state),
    notice: state.notice,
    aiEnabled: Boolean(runtime.ai?.apiKey) || isAiEnabled()
  }
}

const SCORE_EXAMPLES = {
  a: [[5, 5, 4, 5, 4, 4], [5, 4, 5, 5, 5, 4]],
  b: [[2, 2, 3, 3, 2, 2], [4, 3, 3, 3, 2, 2]],
  c: [[4, 4, 3, 4, 4, 4], [4, 4, 4, 4, 4, 4]],
  d: [[4, 4, 4, 4, 4, 4], [4, 4, 4, 4, 4, 5]]
}

export async function makeState(preset) {
  requireCondition(['ready', 'guided', 'fresh'].includes(preset), 'INVALID_PRESET', 'Chọn một cấu hình demo hợp lệ.')
  const now = new Date()
  const at = now.toISOString()
  const state = {
    generation: randomUUID(),
    actor: { role: 'team', teamId: 'a', judgeId: 'j1' },
    phase: preset === 'ready' ? 'closed' : 'open',
    deadline: new Date(now.getTime() + (preset === 'ready' ? -60_000 : 3_600_000)).toISOString(),
    rubrics: preset === 'fresh' ? [] : [{ version: 1, criteria, publishedAt: at }],
    drafts: {},
    submissions: {},
    assessments: {},
    reviews: {},
    feedback: {},
    publication: null
  }
  if (preset === 'fresh') return state

  for (const team of teams) {
    if (preset === 'guided' && team.id === 'a') continue
    const fixtureId = `${team.id}-final`
    const source = fixtures[fixtureId]
    const document = await loadFixture(fixtureId)
    const submission = {
      id: randomUUID(),
      teamId: team.id,
      rubricVersion: 1,
      receipt: `HJ-${randomUUID().slice(0, 12).replace('-', '').toUpperCase()}`,
      submittedAt: new Date(now.getTime() - 120_000).toISOString(),
      name: document.name,
      pages: document.pages,
      videoUrl: source.videoUrl ?? 'https://example.com/demo-video',
      prototypeUrl: source.prototypeUrl ?? 'https://example.com/demo-prototype',
      flags: [],
      fixtureId
    }
    state.submissions[team.id] = submission
    if (preset !== 'ready') continue

    const generated = await runAi('assessment', { criteria, pages: submission.pages }, { mode: 'sample', fixtureId })
    state.assessments[submission.id] = {
      status: 'done',
      assessment: buildAssessment(criteria, generated, submissionFlags(state, submission))
    }
    state.reviews[submission.id] = Object.fromEntries(JUDGES.map((judgeId, index) => [
      judgeId,
      {
        judgement: 'Nhận định mô phỏng. Đã đọc memo và đối chiếu rubric trong bản demo.',
        scores: Object.fromEntries(criteria.map((item, criterionIndex) => [item.id, SCORE_EXAMPLES[team.id][index][criterionIndex]])),
        rationale: 'Điểm do giám khảo mô phỏng xác nhận từ bản nộp mẫu.',
        savedAt: at,
        history: [],
        seeded: true
      }
    ]))
  }
  if (preset === 'ready') {
    state.drafts.a = []
    for (const [index, fixtureId] of ['a-revised', 'a-draft'].entries()) {
      const { name, pages } = await loadFixture(fixtureId)
      const { items, issues } = await runAi('draft', { criteria, pages }, { mode: 'sample', fixtureId })
      state.drafts.a.push({
        id: randomUUID(), name, pages, mode: 'sample', items, issues, fixtureId,
        at: new Date(now.getTime() - (index + 3) * 120_000).toISOString()
      })
    }
  }
  return state
}

export function findSubmission(state, id) {
  const submission = Object.values(state.submissions).find(item => item.id === id)
  requireCondition(submission, 'SUBMISSION_NOT_FOUND', 'Không tìm thấy bài nộp.', 404)
  return submission
}

export function submissionFlags(state, submission) {
  const flags = [...submission.flags]
  const text = submission.pages.map(page => page.text).join(' ')
  const fixture = fixtures[submission.fixtureId]
  if (!fixture?.videoSeconds || submission.videoUrl !== fixture.videoUrl) {
    flags.push('Video: Cần kiểm tra thủ công')
  }
  flags.push('Prototype: Cần kiểm tra thủ công')
  if ([text, ...Object.values(submission.supplementalSources ?? {})].some(hasInstruction)) {
    flags.push('Phát hiện nội dung có thể tác động AI')
  }
  const similar = Object.values(state.submissions).some(other =>
    submission.id !== other.id && similarMemos(text, other.pages.map(page => page.text).join(' '))
  )
  if (similar) flags.push('Nội dung giống bài nộp khác, cần đối chiếu')
  return [...new Set(flags)]
}

export function exposeSubmission(state, submission, withContent = true) {
  const { id, teamId, rubricVersion, receipt, submittedAt, name, pages, videoUrl, prototypeUrl, supplementalSources } = submission
  return {
    id, teamId, rubricVersion, receipt, submittedAt, name,
    ...(withContent && { pages, ...(supplementalSources && { supplementalSources }) }),
    videoUrl, prototypeUrl, flags: submissionFlags(state, submission)
  }
}

export function buildAssessment(rubricCriteria, result, flags) {
  const { mode, items, meta } = result
  const scores = validateScores(rubricCriteria, Object.fromEntries(items.map(item => [item.criterionId, item.score])))
  return {
    mode, items, total: weightedTotal(rubricCriteria, scores),
    flags: [...new Set([...flags, ...result.flags, ...items.filter(item => item.gap).map(item => `Thiếu căn cứ: ${rubricCriteria.find(criterion => criterion.id === item.criterionId).name}`)])],
    ...(meta && { meta })
  }
}

export function exposeReview(review) {
  if (!review) return null
  const { judgement, scores, rationale, savedAt, history } = review
  return { judgement, scores, rationale, savedAt, history, ...(review.seeded && { simulated: true }) }
}

function finalReviews(state, submission) {
  return JUDGES.map(id => state.reviews[submission.id]?.[id]).filter(review => review?.scores)
}

export function judgeSummaries(state, submission) {
  const rubric = rubricFor(state, submission)
  const reviews = finalReviews(state, submission)
  const scores = reviews.map(review => weightedTotal(rubric.criteria, review.scores))
  const total = reviews.length === JUDGES.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null
  const flags = []
  if (total === null) flags.push('Chưa đủ hai giám khảo xác nhận')
  if (reviews.length === JUDGES.length && (
    Math.abs(scores[0] - scores[1]) >= JUDGE_GAP ||
    rubric.criteria.some(({ id }) => Math.abs(reviews[0].scores[id] - reviews[1].scores[id]) >= 2)
  )) flags.push('Chênh lệch lớn giữa giám khảo')
  return { total, flags, reviews }
}

export function resultRows(state, topN) {
  const rows = Object.values(state.submissions).map(submission => {
    const { total, flags, reviews } = judgeSummaries(state, submission)
    const feedback = state.feedback[submission.teamId]
    return {
      teamId: submission.teamId,
      submissionId: submission.id,
      total,
      reviewCount: reviews.length,
      flags: [...flags, ...submissionFlags(state, submission)],
      feedback: feedback?.text,
      approved: Boolean(feedback?.approved),
      selected: false
    }
  }).sort((a, b) => (b.total ?? -1) - (a.total ?? -1) || a.teamId.localeCompare(b.teamId))
  const above = rows[topN - 1]
  const below = rows[topN]
  if (above?.total != null && below?.total != null && above.total - below.total <= CUTOFF_MARGIN) {
    for (const row of rows) {
      if (row.total != null && row.total >= below.total && row.total <= above.total) {
        row.flags.push('Sát ngưỡng chọn đội')
      }
    }
  }
  return rows
}

export function currentResults(state) {
  if (state.publication) return state.publication
  const topN = Math.min(2, Object.keys(state.submissions).length)
  return { topN, rows: resultRows(state, topN) }
}
