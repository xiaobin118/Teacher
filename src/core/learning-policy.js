import { dimensions } from './dimensions.js'

// Follow DSH teachingAction's single-step approach. Desktop context owns
// learner requests, active-session priorities and misconception checks.
export function recommend(lesson, plan) {
  const { style, profile, daily, quizzes, experiments, interactive } = plan
  if (lesson.status !== 'active') return { action: lesson.status === 'paused' ? 'resume' : 'clarify', reason: lesson.status }
  const choice = lesson.suggestion
  if (lesson.request) return { action: lesson.request, reason: 'requested',
    ...(lesson.focus && { target: lesson.focus.goalId }) }
  if (lesson.step === 'respond') return { action: 'discuss', reason: 'response' }
  if (style.questions && choice?.reason === 'untried' && quizzes[0]?.attempts === 0) {
    return { ...choice, quizId: quizzes[0].quizId }
  }
  if (style.interactive !== 'never' && choice?.reason === 'unfinished' && experiments.length) {
    return { ...choice, experimentId: experiments[0].experimentId }
  }
  const fallback = style.method === 'example' || !style.questions ? 'example' : 'ask'
  if (choice && !['transfer', 'recall'].includes(choice.reason)) {
    const { action, reason, goalId, knowledgeId } = choice
    const target = goalId ?? knowledgeId
    const disabled = (action === 'quiz' && !style.questions) || (action === 'experiment' && style.interactive === 'never')
    return { action: disabled ? fallback : action, reason, ...(target && { target }) }
  }
  if (profile && ['resolve', 'discuss', 'example'].includes(profile.action)) return profile
  if (profile?.action === 'check') return style.questions ? profile : { ...profile, action: fallback }
  const next = daily.find(row => !lesson.study || row.topic === lesson.study.topic)
  if (next) return { action: next.kind === 'revisit' ? 'example' : style.questions ? 'quiz' : fallback,
    reason: next.kind, target: next.topic }
  if (profile) return style.questions ? profile : { ...profile, action: fallback }
  if (choice) return choice
  if (style.interactive === 'always' && interactive.length === 1) {
    return { action: 'interactive', reason: 'reuse', fileId: interactive[0].id }
  }
  return { action: fallback, reason: 'session' }
}

// Restrict counts to this course. The existing unit profile separately uses
// explicitly mapped cross-course skills and reviewed reasoning.
export function summarize(events, nodes, time) {
  const evidence = { independent: { total: 0, correct: 0 }, assisted: 0, excluded: 0 }
  for (const row of dimensions(events, nodes, time).values()) {
    evidence.independent.total += row.independent.total
    evidence.independent.correct += row.independent.correct
    evidence.assisted += row.assisted
    evidence.excluded += row.excluded
  }
  return evidence
}
