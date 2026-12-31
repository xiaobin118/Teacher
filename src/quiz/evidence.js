import { selectAdaptiveDeck } from '../core/adaptive-selection.js'
import { tags } from './schema.js'

function help(assisted, index, retry) {
  if (!assisted || typeof assisted === 'boolean') return { assisted }
  const hintLevel = Number(assisted.levels[index])
  const externalHelp = { '?': null, 0: false, 1: true }[assisted.external[index]]
  return { assisted: hintLevel > 0 || externalHelp, hintLevel, externalHelp, solutionSeen: retry }
}

const normalize = value => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')

// A hint is an exposure even if the learner never submits that deck. Use
// resource revisions for ordering across writers, including tied timestamps.
// Pre-upgrade attempts precede these, with unknown/assisted ties first.
export function exposureIndex(decks) {
  const exposures = []
  for (const { quizId, questions, attempts, exposed, history } of decks) {
    const first = history?.[0]
    for (const [index, question] of questions.entries()) {
      if (!attempts && !exposed?.[index]) continue
      exposures.push({ quizId, question, order: exposed?.[index] ?? 0,
        time: first?.attempt === 1 ? first.timestamp : -1,
        independent: first?.attempt === 1 && help(first.assisted, index, false).assisted === false })
    }
  }
  // Modern ties are one submission. Keep its immutable question order,
  // independent of the grades and self-reports in that submission.
  exposures.sort((a, b) => a.order - b.order || a.time - b.time
    || (a.order ? 0 : Number(a.independent) - Number(b.independent)) || a.quizId.localeCompare(b.quizId))
  const seen = new Map()
  const familiar = new Set()
  function matches(q, record) {
    const keys = [JSON.stringify([normalize(q.prompt), q.options.map(normalize).sort()])]
    if (q.familyId) keys.push('family:' + q.familyId)
    if (!seen.has(q.knowledgeId)) seen.set(q.knowledgeId, new Set())
    const own = seen.get(q.knowledgeId)
    // Changing the assessed topic is required for downstream transfer. Check
    // the named source too, without treating unrelated topics as duplicates.
    const source = q.role === 'transfer' && q.sourceTopic ? seen.get(q.sourceTopic) : null
    const known = keys.some(key => own.has(key) || source?.has(key))
    if (record) for (const key of keys) own.add(key)
    return known
  }
  for (const { question } of exposures) if (matches(question, true)) familiar.add(question)
  return { decks, familiar, known: question => matches(question, false) }
}

// Use all active courses for exposure, only this session for scoring. Unlike
// DSH variant metadata, Teacher's familyId alone cannot prove novelty.
export function selectPending(pending, observed, courseId, now) {
  const index = exposureIndex(observed)
  const candidates = []
  for (const { quizId, questions } of pending) {
    for (const question of questions) {
      if (index.known(question)) continue
      const { knowledgeId, verificationTargets } = question
      candidates.push({ quizId, knowledgeId, verificationTargets })
    }
  }
  return selectAdaptiveDeck(candidates, collectEvidence(index, courseId), now)
}

// Detect repeats across all active courses before scoping a diagnostic to
// one course. A legacy score by itself never generates a synthetic result.
export function collectEvidence({ decks, familiar }, onlyCourse) {
  const events = []
  for (const { courseId, sessionId, quizId, questions, history, topicOverrides } of decks) {
    if (!history || (onlyCourse && courseId !== onlyCourse)) continue
    for (const { attempt, assisted, timestamp, outcomes, hits } of history.toReversed()) {
      for (const [index, question] of questions.entries()) {
        if (outcomes[index] === '-') continue
        const correct = outcomes[index] === '1'
        const retry = attempt > 1
        const event = { courseId, sessionId, quizId, topic: question.knowledgeId, index, attempt,
          correct, retry, timestamp, ...help(assisted, index, retry) }
        if (topicOverrides?.[index]) event.corrected = true
        for (const key of ['familyId', 'sourceTopic', 'role']) {
          if (question[key]) event[key] = question[key]
        }
        if (question.optionMisconceptions) {
          const mask = parseInt(hits.slice(index * 2, index * 2 + 2), 16)
          event.misconceptionIds = tags(question).filter((_, bit) => mask & (1 << bit))
        }
        if (question.verificationTargets) event.verificationTargets = question.verificationTargets
        if (!correct && question.misconceptionId) event.misconceptionId = question.misconceptionId
        if (familiar.has(question)) event.familiar = true
        events.push(event)
      }
    }
  }
  return events.sort((a, b) => b.timestamp - a.timestamp)
}

export function deckSignals(decks) {
  return {
    summary: summarize(decks),
    activity: decks.reduce((total, deck) => total + 1 + deck.attempts, 0),
    count(focus, parents = []) {
      if (!focus) return decks.length
      const targets = new Set([focus.goalId, ...parents])
      return decks.filter(deck => deck.questions.some(q => targets.has(q.knowledgeId)
        && (focus.reason !== 'retention' || q.role === 'retention'))).length
    },
  }
}

function summarize(decks) {
  if (!decks.length) return null
  const weak = decks.flatMap(q => q.missed.map(i => q.questions[i].knowledgeId))
  return {
    count: decks.length, latest: decks[0].latest,
    weakTopics: [...new Set(weak)].slice(0, 5),
    next: decks.some(q => !q.latest) ? 'practice' : weak.length ? 'retry' : 'transfer',
  }
}
