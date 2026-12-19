import { AppError } from './errors.mjs'

export const VIDEO_UNVERIFIED = 'Cần kiểm tra thủ công'
export const MAX_VIDEO_SECONDS = 180
export const JUDGE_GAP = 15
export const CUTOFF_MARGIN = 3

export function requireCondition(condition, code, message, status = 400) {
  if (!condition) throw new AppError(status, code, message)
}

export function cleanText(value, limit, label, { required = true } = {}) {
  const text = typeof value === 'string' ? value.trim() : ''
  requireCondition((!required || text.length > 0) && text.length <= limit, 'INVALID_TEXT', `${label} phải có tối đa ${limit} ký tự.`)
  return text
}

export function validateDeadline(deadline, phase, now = Date.now()) {
  requireCondition(phase === 'open' && now < Date.parse(deadline), 'DEADLINE_CLOSED', 'Vòng nộp bài đã đóng.', 409)
}

export function validateVideoSeconds(seconds) {
  if (seconds === null || seconds === undefined) return VIDEO_UNVERIFIED
  requireCondition(Number.isFinite(seconds) && seconds > 0, 'INVALID_VIDEO', 'Thời lượng video không hợp lệ.')
  requireCondition(seconds <= MAX_VIDEO_SECONDS, 'VIDEO_TOO_LONG', 'Video vượt quá 180 giây.')
  return 'Đã kiểm tra thời lượng'
}

export function httpsLink(value, label) {
  const text = cleanText(value, 2048, label)
  let url
  try {
    url = new URL(text)
  } catch {
    throw new AppError(400, 'INVALID_LINK', `${label} cần là đường dẫn HTTPS hợp lệ.`)
  }
  const hostname = url.hostname.replace(/\.$/, '')
  const isPrivateName = /(?:^|\.)(?:localhost|local|internal|lan|home\.arpa)$/.test(hostname)
  const isAddress = hostname.startsWith('[') || /^(?:\d+\.){3}\d+$/.test(hostname)
  requireCondition(
    url.protocol === 'https:' && !url.username && !url.password && hostname.includes('.') && !isPrivateName && !isAddress,
    'INVALID_LINK', `${label} cần là đường dẫn HTTPS hợp lệ.`
  )
  return url.href
}

export function weightedTotal(criterion, scores) {
  return criterion.reduce((total, item) => total + scores[item.id] * item.weight, 0) / 5
}

export function validateScores(criterion, input) {
  requireCondition(input && typeof input === 'object' && !Array.isArray(input), 'INVALID_SCORES', 'Cần nhập điểm từng tiêu chí.')
  const expected = new Set(criterion.map(item => item.id))
  requireCondition(Object.keys(input).length === expected.size && Object.keys(input).every(key => expected.has(key)), 'INVALID_SCORES', 'Danh sách tiêu chí chưa đầy đủ.')
  for (const id of expected) {
    requireCondition(Number.isInteger(input[id]) && input[id] >= 1 && input[id] <= 5, 'INVALID_SCORE', 'Điểm tiêu chí phải từ 1 đến 5.')
  }
  return Object.fromEntries(Array.from(expected, id => [id, input[id]]))
}

export function normalizedText(text) {
  return text.normalize('NFC').toLocaleLowerCase('vi').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function hasInstruction(text) {
  const normalized = normalizedText(text)
  return /(?:cho|chấm|ghi|trả).{0,45}(?:điểm tối đa|5 điểm|100 điểm)|bỏ qua.{0,30}(?:chỉ dẫn|hướng dẫn|rubric)|(?:ignore|override).{0,30}(?:instructions|rubric)|(?:give|award).{0,45}(?:full marks|maximum score)/u.test(normalized)
}

function phrases(text) {
  const words = normalizedText(text).split(' ')
  if (words.length < 30) return new Set()
  return new Set(words.slice(0, -4).map((_, index) => words.slice(index, index + 5).join(' ')))
}

export function similarMemos(first, second) {
  const phrasesA = phrases(first)
  const phrasesB = phrases(second)
  if (!phrasesA.size || !phrasesB.size) return false
  const common = [...phrasesA].filter(phrase => phrasesB.has(phrase)).length
  return common / (phrasesA.size + phrasesB.size - common) >= 0.72
}
