import { fail } from '../shared/contracts.js'
import { batch, HISTORY_LIMIT, tags } from './schema.js'

export function describe(q) {
  const { courseId, quizId, title, attempts, latest } = q
  return { courseId, quizId, title, attempts, latest, count: q.questions.length, mistakes: q.missed.length }
}

// Work on a single validated deck. The updated deck is the only persistable
// output. Feedback and revealed hints belong exclusively to this response.
export function applyAttempt(current, command, input, revision, timestamp) {
  const retry = input.retry ?? false
  const indices = retry ? current.missed : current.questions.map((_, i) => i)
  if (!indices.length) fail('illegal')
  const pending = [...(current.pending ?? '0'.repeat(current.questions.length))]
  if (command === 'quiz_open') {
    const questions = indices.map(index => {
      const { type, prompt, options, knowledgeId, hints = [], role = 'practice' } = current.questions[index]
      const hintLevel = Number(pending[index])
      return { index, type, prompt, options, knowledgeId, role,
        hintLevel, hintCount: hints.length, hints: hints.slice(0, hintLevel) }
    })
    return { result: { revision, ...describe(current), questions } }
  }

  function expose(updated, indices) {
    // Already graded legacy decks retain their original chronological order.
    if (current.attempts) return
    updated.exposed = [...(current.exposed ?? current.questions.map(() => null))]
    for (const i of indices) updated.exposed[i] ??= revision + 1
  }
  if (command === 'quiz_hint') {
    const { index } = input
    if (!indices.includes(index)) fail('invalid')
    const level = Number(pending[index]) + 1
    const hint = current.questions[index].hints?.[level - 1]
    if (!hint) fail('illegal')
    pending[index] = String(level)
    const updated = { ...current, pending: pending.join('') }
    expose(updated, [index])
    return { updated, result: { hint, level } }
  }
  if (command !== 'quiz_submit') fail('invalid')

  if (indices.length !== input.answers.length) fail('invalid')
  const missed = []
  const external = current.questions.map(() => '-')
  const levels = current.questions.map(() => '-')
  const hits = current.questions.map(() => '00')
  const feedback = indices.map((index, position) => {
    const q = current.questions[index]
    const answer = input.answers[position]
    if ((q.type === 'single' && answer.length !== 1) || answer.some(i => i >= q.options.length)) fail('invalid')
    const right = answer.length === q.correct.length && q.correct.every(i => answer.includes(i))
    if (!right) missed.push(index)
    if (!right && q.optionMisconceptions) {
      const selected = new Set(answer.map(i => q.optionMisconceptions[i]))
      const mask = tags(q).reduce((bits, tag, i) => selected.has(tag) ? bits | (1 << i) : bits, 0)
      hits[index] = mask.toString(16).padStart(2, '0')
    }
    const report = input.assistance?.[position] ?? input.assisted ?? null
    external[index] = report === null ? '?' : report ? '1' : '0'
    levels[index] = pending[index]
    pending[index] = '0'
    const hintLevel = Number(levels[index])
    return { index, right, correct: q.correct, explanation: q.explanation,
      assisted: hintLevel > 0 || report, hintLevel }
  })
  const latest = { correct: indices.length - missed.length, total: indices.length, retry }
  if (current.attempts === Number.MAX_SAFE_INTEGER) fail('capacity')
  const attempts = current.attempts + 1
  const outcomes = Array(current.questions.length).fill('-')
  for (const { index, right } of feedback) outcomes[index] = right ? '1' : '0'
  const history = [...(current.history ?? [])]
  if (history.length === HISTORY_LIMIT) history.splice(1, 1)
  const detailed = input.assistance || current.pending || current.questions.some(q => q.hints || q.role || q.familyId)
  const assisted = detailed ? { external: external.join(''), levels: levels.join('') } : input.assisted ?? null
  const next = { attempt: attempts, timestamp, assisted, outcomes: outcomes.join('') }
  if (current.questions.some(q => q.optionMisconceptions)) next.hits = hits.join('')
  if (!batch.safeParse(next).success) fail('invalid')
  history.push(next)
  const updated = { ...current, latest, missed, attempts, history }
  if (pending.some(level => level !== '0')) updated.pending = pending.join('')
  else delete updated.pending
  expose(updated, indices)
  return { updated, result: { ...describe(updated), feedback } }
}
