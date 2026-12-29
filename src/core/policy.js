import { planPath } from './path.js'
import { independentAttempt, rankParents, recent } from './evidence.js'
import { retentionDelay } from './transfer.js'

// Only actions explicitly chosen by the learner can become focused requests.
export const focusedActions = Object.freeze({
  contrast: 'quiz', counterexample: 'example', independent: 'quiz', retention: 'quiz',
  apply: 'experiment', recheck: 'quiz', branches: 'quiz',
})
const focus = (reason, goalId) => ({ action: focusedActions[reason], reason, goalId })
const responding = new Set(['verify', 'respond', 'review', 'summarize'])

function prerequisite(lesson, topic, nodes, events, now) {
  const parents = new Set(nodes.find(n => n.id === topic)?.prerequisites)
  if (!parents.size || planPath(nodes, topic).status !== 'ok') return null
  const allowed = id => lesson.actions.includes('prerequisite') && !lesson.topics.includes(id)
  const ranked = rankParents(parents, events, now)
  if (ranked.every(row => row.reason === 'correct')) return focus('recheck', topic)
  if (parents.size === 1) {
    const [{ id }] = ranked
    if (allowed(id)) return { action: 'prerequisite', knowledgeId: id, reason: 'missed' }
    return null
  }
  const missed = ranked.filter(row => row.reason === 'missed')
  if (missed.length === 1 && allowed(missed[0].id)) {
    return { action: 'prerequisite', reason: 'evidence', knowledgeId: missed[0].id }
  }
  return focus('branches', topic)
}

// The notebook retains all mistakes. A later independent success can retire a
// suggestion without changing any quiz result or deleting those mistakes.
function byTopic(events, now) {
  const topics = new Map()
  for (const event of events) {
    const { topic, timestamp } = event
    if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > now) continue
    if (!topics.has(topic)) topics.set(topic, { topic, last: 0, lastMiss: -1, tagged: false, independent: [] })
    const row = topics.get(topic)
    row.last = Math.max(row.last, timestamp)
    if (event.correct === false) row.lastMiss = Math.max(row.lastMiss, timestamp)
    if (event.familyId) row.tagged = true
    if (!event.familyId || !independentAttempt(event)) continue
    row.independent.push(event)
  }
  for (const row of topics.values()) {
    row.independent.sort((a, b) => b.timestamp - a.timestamp || Number(a.correct) - Number(b.correct)
      || a.familyId.localeCompare(b.familyId, 'en'))
    row.best = row.independent[0]
    row.passed = row.best?.correct && row.best.timestamp > row.lastMiss
  }
  return [...topics.values()].sort((a, b) => b.last - a.last || a.topic.localeCompare(b.topic, 'en'))
}

// Input is already checked for familiar questions across active courses.
// Use other courses' timestamps only for spacing, never for diagnosis.
export function recommend({ lesson, quiz, experiment, nodes, pending, events, allEvents, diagnosis, now, unopened }) {
  if (lesson.status !== 'active') return null
  if (pending) return { action: pending, reason: 'requested' }
  if (quiz?.next === 'practice') return { action: 'quiz', reason: 'untried' }
  if (unopened || (experiment?.count && !experiment.latest)) return { action: 'experiment', reason: 'unfinished' }
  const rows = byTopic(events, now)
  const recorded = new Set(events.map(e => e.topic))
  const weak = (quiz?.weakTopics ?? []).filter(id => {
    const row = rows.find(item => item.topic === id)
    return row ? !row.passed && row.lastMiss >= 0 : !recorded.has(id)
  })
  for (const topic of weak) {
    const support = prerequisite(lesson, topic, nodes, events, now)
    if (support) return support
  }
  const hypothesis = diagnosis[0]
  if (hypothesis) {
    if (hypothesis.action === 'explain' && lesson.step === 'example') return focus('recheck', hypothesis.topic)
    return focus(hypothesis.action === 'explain' ? 'counterexample' : 'contrast', hypothesis.topic)
  }
  const lab = experiment?.latest
  if (lab && !lab.complete) return { action: 'experiment', reason: 'unfinished' }
  const missed = rows.find(r => r.best && !r.best.correct && now - r.best.timestamp <= recent)
  if (missed) {
    const { topic, best, independent } = missed
    const mixed = independent.some(e => e.correct && e.familyId !== best.familyId
      && e.timestamp < best.timestamp && now - e.timestamp <= recent)
    if (mixed && !lab) return focus('apply', topic)
    if (mixed || lesson.step === 'example' || !weak.includes(topic)) return focus('recheck', topic)
  }
  if (weak.length && lesson.actions.includes('example') && lesson.step !== 'example') {
    return { action: 'example', reason: 'missed' }
  }
  if (weak.length) {
    const target = rows.find(r => r.tagged && weak.includes(r.topic))
    if (target) return focus(target.best && !target.best.correct ? 'recheck' : 'independent', target.topic)
    return { action: 'quiz', reason: 'missed' }
  }
  const uncertain = rows.find(r => r.tagged && !r.passed)
  if (uncertain) return focus('independent', uncertain.topic)
  const passed = rows.filter(r => r.passed)
  if (passed.length) {
    const last = new Map()
    for (const e of allEvents) {
      if (Number.isSafeInteger(e.timestamp) && e.timestamp >= 0 && e.timestamp <= now) {
        last.set(e.topic, Math.max(last.get(e.topic) ?? 0, e.timestamp))
      }
    }
    const due = passed.find(r => now - (last.get(r.topic) ?? r.last) >= retentionDelay)
    if (due) return focus('retention', due.topic)
  }
  if (responding.has(lesson.step)) return null
  const current = passed.find(row => row.topic === lesson.topics[0])
  if (current && lesson.step !== 'selfExplain' && lesson.actions.includes('selfExplain')) {
    return { action: 'selfExplain', reason: 'recall', goalId: current.topic }
  }
  const legacy = quiz?.next === 'transfer' && (!events.length || rows.length)
  if ((passed.length || legacy || lab?.complete) && lesson.actions.includes('verify')) {
    return { action: 'verify', reason: 'transfer' }
  }
  return null
}
