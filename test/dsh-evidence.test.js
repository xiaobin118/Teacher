import test from 'node:test'
import assert from 'node:assert/strict'
import { quizStore, upstreamModule } from '../scripts/dsh-test-helpers.mjs'
import { readEvidence, runQuiz } from '../src/quiz-service.js'
import { independentAttempt, rankParents } from '../src/core/evidence.js'
import { diagnose } from '../src/core/diagnosis.js'

const { loadClient, NOW, sampleQuestion, sampleDeck } = await upstreamModule('test/learning-helpers.mjs')
const { callJson } = loadClient()
const topic = 'gd.convergence'
const question = sampleQuestion({ knowledgeIds: [topic] })

// Run both graders. Never use the result of one to set the other's correctness.
function dsh(q, selected, extra = {}) {
  const attempt = callJson('buildLearningAttempt', {
    deck: sampleDeck({ questions: [q] }), question: q, selected,
    id: 'first', submittedAt: NOW - 1, eventSchemaVersion: 2, ...extra,
  })
  const event = callJson('toQuizAttemptEvent', attempt)
  assert.deepEqual(callJson('quizAttemptFromEvent', event), attempt)
  return attempt
}

function evidence(...attempts) {
  const result = callJson('deriveQuizEvidence', attempts, NOW)
  assert.equal(result.counts.invalid, 0)
  return result.evidence
}

function save(store, q, quizId = 'quiz', extra = {}) {
  return runQuiz(store, 'quiz_save', {
    courseId: 'gd', quizId, title: 'Gradient descent',
    questions: [{
      type: q.answers ? 'multiple' : 'single', prompt: q.prompt, options: q.options.map(o => o.text),
      correct: q.answers ?? [q.answer], explanation: q.steps[0].body, hints: ['Check the step size'],
      ...(q.knowledgeIds.length === 1 ? { knowledgeId: q.knowledgeIds[0] } : { knowledgeIds: q.knowledgeIds }),
      familyId: q.variantFamilyId, ...extra,
    }],
  })
}

function submit(store, selected, { quizId = 'quiz', help = 'none', retry = false, time = NOW - 1 } = {}) {
  let { revision } = runQuiz(store, 'quiz_open', { quizId, retry })
  if (help === 'hint') revision = runQuiz(store, 'quiz_hint', { quizId, revision, index: 0 }).revision
  const { feedback } = runQuiz(store, 'quiz_submit', {
    quizId, revision, retry, answers: [selected], assisted: help === 'unknown' ? undefined : help === 'external',
  }, () => time)
  const [event] = readEvidence(store)
  assert.equal(event.correct, feedback[0].right)
  assert.deepEqual([event.quizId, event.index, event.timestamp], [quizId, 0, time])
  return event
}

test('single and exact multi-select sets agree on first-attempt grades and independent counts', () => {
  const multi = { ...question, answers: [0, 2], answer: undefined }
  for (const [q, selected, right] of [
    [question, [0], true], [question, [1], false],
    [multi, [2, 0], true], [multi, [0], false], [multi, [0, 1, 2], false],
  ]) {
    const store = quizStore()
    save(store, q)
    const event = submit(store, selected)
    const attempt = dsh(q, selected)
    const [row] = evidence(attempt)
    assert.deepEqual([attempt.isCorrect, event.correct], [right, right])
    assert.deepEqual([row.knowledgeId, row.timestamp], [event.topic, event.timestamp])
    assert.deepEqual([row.reason, row.outcome, row.evidenceWeight], ['independent', right ? 'success' : 'failure', 1])
    assert.equal(independentAttempt(event), row.independent)
    assert.equal(callJson('buildStudentModel', [row])[0].independentEvidenceCount, 1)
    assert.equal(rankParents([topic], [event], NOW)[0].reason, right ? 'correct' : 'missed')
  }
})

test('confidence changes DSH diagnostic counts but does not reweight BKT or exist in desktop history', () => {
  const estimates = []
  for (const confidence of [undefined, 1, 4]) {
    const attempt = dsh(question, [1], { confidence })
    assert.equal(attempt.confidence, confidence ?? null)
    const [row] = evidence(attempt)
    const support = callJson('deriveMisconceptionEvidence', [attempt])
    const aggregates = callJson('aggregateMisconceptions', support)
    const { targets } = callJson('buildMisconceptionReviewPlan', aggregates)
    assert.deepEqual(targets.map(t => [t.id, t.state, t.highConfidenceErrors]),
      [['always-converges', 'suspected', confidence === 4 ? 1 : 0]])
    assert.equal(row.evidenceWeight, 1)
    estimates.push(callJson('buildStudentModel', [row])[0].masteryEstimate)
  }
  assert.ok(estimates.every(p => Number.isFinite(p) && p === estimates[0]))
  const store = quizStore()
  save(store, question, 'quiz', { familyId: 'rate', misconceptionId: 'always-converges' })
  const event = submit(store, [1])
  assert.equal(event.confidence, undefined)
  assert.deepEqual(diagnose([event], NOW).map(t => [t.misconceptionId, t.action]), [['always-converges', 'contrast']])
})

test('hints, external help and missing declarations have no DSH field and never promote desktop attempts', () => {
  for (const [help, assisted, hint, external] of [
    ['hint', true, 1, false], ['external', true, 0, true], ['unknown', null, 0, null],
  ]) {
    const store = quizStore()
    save(store, question)
    const event = submit(store, [0], { help })
    assert.deepEqual([event.assisted, event.hintLevel, event.externalHelp], [assisted, hint, external])
    assert.equal(independentAttempt(event), false)
    assert.equal(rankParents([topic], [event], NOW)[0].reason, assisted ? 'assisted' : 'unverified')
    const [row] = evidence(dsh(question, [0]))
    assert.deepEqual([row.reason, row.evidenceWeight], ['independent', 1])
  }
})

test('reopening a graded question excludes the solution exposure and mistake retry', () => {
  for (const retry of [false, true]) {
    const store = quizStore()
    save(store, question)
    submit(store, [1])
    const event = submit(store, [0], { retry, time: NOW })
    const after = dsh(question, [0], {
      id: 'second', submittedAt: NOW, attemptNumber: 2, mode: retry ? 'retry' : 'practice',
      explanationViewedBefore: true,
    })
    const [, row] = evidence(dsh(question, [1]), after)
    assert.deepEqual([row.reason, row.evidenceWeight], ['explanation-viewed', 0])
    assert.deepEqual([event.retry, event.solutionSeen, independentAttempt(event)], [true, true, false])
    assert.equal(rankParents([topic], readEvidence(store), NOW)[0].reason, 'missed')
  }
})

test('DSH identity spans versions while desktop compares content and conservatively blocks entire families', () => {
  const family = { ...question, variantFamilyId: 'rate', variant: { type: 'original' } }
  for (const [first, next, reason, familiar] of [
    [question, { ...question, options: question.options.toReversed(), answer: 2 }, 'repeated-question', true],
    [question, { ...question, prompt: 'Revised wording' }, 'repeated-question', false],
    [family, { ...family, id: 'q2', prompt: 'New value', variant: { type: 'parameter' } }, 'repeated-family', true],
    [family, { ...family, id: 'q3', prompt: 'New structure', variant: { type: 'structural' } }, 'independent', true],
  ]) {
    const before = dsh(first, [0])
    const after = dsh(next, [next.answer], { id: 'second', submittedAt: NOW })
    const [a, b] = evidence(before, after)
    assert.notEqual(before.questionVersion, after.questionVersion)
    assert.equal(a.questionKey === b.questionKey, first.id === next.id)
    assert.deepEqual([b.reason, b.evidenceWeight], [reason, reason === 'independent' ? 1 : 0])
    const store = quizStore()
    save(store, first)
    submit(store, [0])
    // Teacher decks are immutable. A revised prompt must use a new quiz ID.
    save(store, next, 'revised')
    const event = submit(store, [next.answer], { quizId: 'revised', time: NOW })
    assert.equal(Boolean(event.familiar), familiar)
    assert.equal(independentAttempt(event), !familiar)
  }
})

test('multi-knowledge errors retain only selected distractors and cannot be flattened to one desktop topic', () => {
  const multi = { ...question, knowledgeIds: [topic, 'gd.gradient'] }
  const attempt = dsh(multi, [1])
  assert.deepEqual(attempt.misconceptionSnapshots.map(s => [s.id, s.optionIndexes]), [['always-converges', [1]]])
  assert.deepEqual(evidence(attempt).map(r => [r.knowledgeId, r.reason, r.evidenceWeight, r.misconceptionIds]), [
    [topic, 'multi-knowledge', 0, ['always-converges']], ['gd.gradient', 'multi-knowledge', 0, []],
  ])
  const store = quizStore()
  assert.throws(() => save(store, multi), { code: 'invalid' })
  for (const knowledgeIds of [[], ['梯度下降']]) {
    const untagged = { ...question, knowledgeIds }
    assert.deepEqual(evidence(dsh(untagged, [1])), [])
    assert.throws(() => save(store, untagged), { code: 'invalid' })
  }
  assert.deepEqual(readEvidence(store), [])
})

test('desktop question-level suggestions cannot identify which distractor was selected', () => {
  const q = { ...question, variantFamilyId: 'rate' }
  for (const selected of [[1], [2]]) {
    const store = quizStore()
    save(store, q, 'quiz', { misconceptionId: 'always-converges' })
    const event = submit(store, selected)
    const attempt = dsh(q, selected)
    assert.deepEqual(attempt.misconceptionIds, selected[0] === 1 ? ['always-converges'] : ['zero-gradient'])
    assert.equal(event.misconceptionId, 'always-converges')
    assert.equal(event.selected, undefined)
  }
})
