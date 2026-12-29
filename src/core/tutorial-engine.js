// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT

import {
  HISTORY_STABLE_ID_PATTERN, LEARNING_CORE_CONTROL_CHARS, historyExactKeys,
  historyJsonEqual, validateLearningEnvelope,
} from './validation.js'

/**
 * Pure tutorial transitions. The caller supplies the clock, authorized course,
 * prerequisite and citation. A review is a learner decision, never a grade.
 * Neither a response nor the assessor's prose crosses the persistence boundary.
 */
const TUTORIAL_PLAN = ['ask', 'explain', 'verify', 'summarize']
const TUTORIAL_STEPS = [...TUTORIAL_PLAN, 'example', 'counterexample', 'hint',
  'selfExplain', 'skip', 'prerequisite', 'respond', 'review']
const TUTORIAL_STATUS = { pause: 'paused', resume: 'active', finish: 'completed', cancel: 'cancelled' }
const TUTORIAL_ACTIONS = ['start', ...TUTORIAL_STEPS, ...Object.keys(TUTORIAL_STATUS)]
const TUTORIAL_EXPOSURES = ['explain', 'example', 'counterexample', 'hint']
const TUTORIAL_TYPES = {
  start: 'tutorial.session_started', respond: 'tutorial.response_recorded',
  review: 'tutorial.assessment_reviewed', finish: 'tutorial.session_completed',
  cancel: 'tutorial.session_cancelled',
}
export const TUTORIAL_EVENT_TYPES = Object.freeze([...Object.values(TUTORIAL_TYPES), 'tutorial.step'])
const TUTORIAL_INPUT = ['sessionId', 'courseId', 'goal', 'topicKnowledgeIds', 'materialRefs']

function tutorialList(value, max, valid) {
  return Array.isArray(value) && value.length <= max && Object.keys(value).length === value.length
    && [...value].every(valid)
}

export function tutorialIds(value, max) {
  return tutorialList(value, max, id => typeof id === 'string' && HISTORY_STABLE_ID_PATTERN.test(id))
    && new Set(value).size === value.length
}

function tutorialText(value) {
  return typeof value === 'string' && value.length <= 240 && !LEARNING_CORE_CONTROL_CHARS.test(value)
}

export function tutorialCourseKey(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value)
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(value)
}

export function tutorialTime(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000
}

function tutorialIdentity(value) {
  return tutorialCourseKey(value.courseId) && tutorialIds([value.sessionId], 1)
    && Number.isSafeInteger(value.revision) && value.revision > 0
}

function tutorialRef(ref, courseId) {
  return historyExactKeys(ref, ['courseId', 'materialId', 'startLine', 'endLine', 'sha256'])
    && ref.courseId === courseId && tutorialCourseKey(ref.materialId)
    && Number.isSafeInteger(ref.startLine) && Number.isSafeInteger(ref.endLine)
    && ref.startLine > 0 && ref.startLine <= ref.endLine && ref.endLine - ref.startLine < 200
    && typeof ref.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(ref.sha256)
}

function tutorialReview(value) {
  if (!historyExactKeys(value, ['decision', 'inconclusive', 'hasMissing', 'hasMisconception'])) return false
  if (value.decision === 'reject') {
    return value.inconclusive === null && value.hasMissing === false && value.hasMisconception === false
  }
  return ['confirm', 'correct'].includes(value.decision) && typeof value.inconclusive === 'boolean'
    && typeof value.hasMissing === 'boolean' && typeof value.hasMisconception === 'boolean'
}

export function validateTutorialRubric(rubric, session) {
  const prose = ['claim', 'observed', 'missing', 'misconception', 'explanation']
  if (!validateTutorialSession(session)
    || !historyExactKeys(rubric, [...prose, 'knowledgeIds', 'inconclusive'])) return false
  const allowed = session.prerequisiteId ? [session.prerequisiteId] : session.topicKnowledgeIds
  return prose.every(key => tutorialText(rubric[key])) && !!rubric.claim.trim() && !!rubric.explanation.trim()
    && typeof rubric.inconclusive === 'boolean' && tutorialIds(rubric.knowledgeIds, 4)
    && rubric.knowledgeIds.every((id, i) => id === allowed[i])
    && rubric.knowledgeIds.length === allowed.length
}

export function validateTutorialSession(s) {
  if (!historyExactKeys(s, [...TUTORIAL_INPUT, 'schemaVersion', 'policyVersion', 'revision', 'createdAt',
    'updatedAt', 'checkpoints', 'plannedObjectives', 'currentStep', 'status', 'exposed', 'hintLevel',
    'fallbackCount', 'prerequisiteId', 'review'])) return false
  if (s.schemaVersion !== 1 || s.policyVersion !== 1 || !tutorialIdentity(s)
    || !tutorialTime(s.createdAt) || !tutorialTime(s.updatedAt) || s.updatedAt < s.createdAt
    || !tutorialText(s.goal) || !s.goal.trim() || !tutorialIds(s.topicKnowledgeIds, 3)
    || !tutorialList(s.materialRefs, 1, ref => tutorialRef(ref, s.courseId))
    || !tutorialList(s.plannedObjectives, TUTORIAL_PLAN.length, (step, i) => step === TUTORIAL_PLAN[i])
    || s.plannedObjectives.length !== TUTORIAL_PLAN.length || !TUTORIAL_STEPS.includes(s.currentStep)
    || !tutorialList(s.checkpoints, 12, action => TUTORIAL_ACTIONS.includes(action))
    || s.checkpoints.length !== Math.min(s.revision, 12)) return false
  const last = s.checkpoints.at(-1)
  return (s.status === (TUTORIAL_STATUS[last] ?? 'active'))
    && (s.checkpoints.indexOf('start') === (s.revision <= 12 ? 0 : -1))
    && (last !== 'start' || (s.currentStep === 'ask' && s.updatedAt === s.createdAt))
    && (!TUTORIAL_STEPS.includes(last) || last === s.currentStep)
    && typeof s.exposed === 'boolean' && (s.exposed || !s.checkpoints.some(x => TUTORIAL_EXPOSURES.includes(x)))
    && [0, 1, 2, 3].includes(s.hintLevel) && (!s.hintLevel || s.exposed)
    && [0, 1, 2, 3].includes(s.fallbackCount)
    && (s.prerequisiteId === null || (s.fallbackCount > 0 && tutorialIds([s.prerequisiteId], 1)))
    && (s.currentStep !== 'prerequisite' || s.prerequisiteId !== null)
    && (s.review === null ? s.currentStep !== 'review' : tutorialReview(s.review))
}

function tutorialEventType(action) {
  return TUTORIAL_TYPES[action] ?? 'tutorial.step'
}

export function validateTutorialEvent(e) {
  if (!historyExactKeys(e, ['schemaVersion', 'source', 'type', 'id', 'subject', 'timestamp', 'knowledgeIds', 'payload'])
    || e.schemaVersion !== 1 || e.source !== 'tutorial' || !tutorialTime(e.timestamp)
    || !tutorialIds(e.knowledgeIds, 3)) return false
  const p = e.payload
  return historyExactKeys(p, ['sessionId', 'courseId', 'revision', 'action', 'step', 'exposed', 'review'])
    && tutorialIdentity(p) && e.id === 'tutorial.' + p.sessionId + '.' + p.revision
    && e.subject === p.courseId && TUTORIAL_ACTIONS.includes(p.action) && e.type === tutorialEventType(p.action)
    && TUTORIAL_STEPS.includes(p.step) && (!TUTORIAL_STEPS.includes(p.action) || p.action === p.step)
    && typeof p.exposed === 'boolean' && (p.exposed || !TUTORIAL_EXPOSURES.includes(p.step))
    && (p.revision === 1 ? p.action === 'start' && p.step === 'ask' && !p.exposed : p.action !== 'start')
    && (p.action === 'review' ? tutorialReview(p.review) : p.review === null)
    && validateLearningEnvelope(e)?.kind === 'v1'
}

export function tutorialActions(s) {
  if (!validateTutorialSession(s)) return []
  if (s.status === 'paused') return ['resume', 'cancel']
  if (s.status !== 'active') return []
  const actions = ['ask', 'explain', 'example', 'counterexample', 'selfExplain',
    'verify', 'skip', 'summarize', 'pause', 'finish', 'cancel']
  if (s.fallbackCount < 3) actions.push('prerequisite')
  if (s.hintLevel < 3) actions.push('hint')
  if (['ask', 'prerequisite', 'selfExplain', 'verify', 'hint'].includes(s.currentStep)) actions.push('respond')
  if (s.currentStep === 'respond') actions.push('review')
  return actions
}

function tutorialResult(session, action) {
  if (!validateTutorialSession(session)) return { ok: false, error: 'invalid' }
  const { courseId, sessionId, revision, prerequisiteId, exposed } = session
  const event = {
    schemaVersion: 1, source: 'tutorial', type: tutorialEventType(action),
    id: 'tutorial.' + sessionId + '.' + revision, subject: courseId, timestamp: session.updatedAt,
    knowledgeIds: prerequisiteId ? [prerequisiteId] : [...session.topicKnowledgeIds],
    payload: { sessionId, courseId, revision, action, step: session.currentStep, exposed,
      review: action === 'review' ? { ...session.review } : null },
  }
  return { ok: true, session, event }
}

export function startTutorial(input, now) {
  if (!historyExactKeys(input, TUTORIAL_INPUT)) return { ok: false, error: 'invalid' }
  return tutorialResult({
    ...input, schemaVersion: 1, policyVersion: 1, revision: 1, createdAt: now, updatedAt: now,
    checkpoints: ['start'], plannedObjectives: [...TUTORIAL_PLAN], currentStep: 'ask', status: 'active',
    exposed: false, hintLevel: 0, fallbackCount: 0, prerequisiteId: null, review: null,
  }, 'start')
}

// Use the same reducer at the write boundary without reconstructing private text.
function tutorialReduce(s, type, now, knowledgeId, review) {
  const next = { ...s, revision: s.revision + 1, updatedAt: now,
    checkpoints: [...s.checkpoints.slice(-11), type],
    status: TUTORIAL_STATUS[type] ?? 'active',
    currentStep: TUTORIAL_STEPS.includes(type) ? type : s.currentStep,
    exposed: s.exposed || TUTORIAL_EXPOSURES.includes(type) }
  if (type === 'hint') next.hintLevel++
  if (type === 'prerequisite') {
    if (!tutorialIds([knowledgeId], 1) || knowledgeId === s.prerequisiteId) return { ok: false, error: 'invalid' }
    next.prerequisiteId = knowledgeId
    next.fallbackCount++
  }
  if (['skip', 'verify', 'summarize'].includes(type)) next.prerequisiteId = null
  if (type === 'respond' || next.prerequisiteId !== s.prerequisiteId) next.review = null
  if (type === 'review') next.review = review
  return tutorialResult(next, type)
}

export function advanceTutorial(session, action, now) {
  const invalid = { ok: false, error: 'invalid' }
  if (!validateTutorialSession(session) || !tutorialTime(now) || !Number.isSafeInteger(action?.revision)) return invalid
  if (action.revision !== session.revision || now < session.updatedAt) return { ok: false, error: 'stale' }
  const { type } = action
  if (!tutorialActions(session).includes(type)) return { ok: false, error: 'illegal' }
  const fields = ['type', 'revision']
  if (type === 'prerequisite') fields.push('knowledgeId')
  let review = null
  if (type === 'review') {
    fields.push('decision')
    const { decision, rubric } = action
    if (decision === 'reject') {
      review = { decision, inconclusive: null, hasMissing: false, hasMisconception: false }
    } else {
      fields.push('rubric')
      if (!['confirm', 'correct'].includes(decision) || !validateTutorialRubric(rubric, session)) return invalid
      review = { decision, inconclusive: rubric.inconclusive,
        hasMissing: !!rubric.missing.trim(), hasMisconception: !!rubric.misconception.trim() }
    }
  }
  if (!historyExactKeys(action, fields)) return invalid
  return tutorialReduce(session, type, now, action.knowledgeId, review)
}

function tutorialReplayStep(previous, session, event) {
  if (!validateTutorialEvent(event)) return null
  const { action, review } = event.payload
  let expected
  if (previous == null) {
    const input = Object.fromEntries(TUTORIAL_INPUT.map(key => [key, session[key]]))
    expected = startTutorial(input, session.createdAt)
  } else {
    if (!tutorialActions(previous).includes(action) || event.timestamp < previous.updatedAt) return null
    expected = tutorialReduce(previous, action, event.timestamp, event.knowledgeIds[0], review)
  }
  return expected.ok && historyJsonEqual(event, expected.event) ? expected.session : null
}

export function validateTutorialTransition(previous, transition) {
  if (transition?.ok !== true || !validateTutorialSession(transition.session)) return false
  const expected = tutorialReplayStep(previous, transition.session, transition.event)
  return historyJsonEqual(expected, transition.session)
}

export function validateTutorialReplay(session, events) {
  if (!validateTutorialSession(session) || !Array.isArray(events) || session.revision !== events.length) return false
  let state = null
  for (const event of events) {
    state = tutorialReplayStep(state, session, event)
    if (!state) return false
  }
  return historyJsonEqual(state, session)
}
