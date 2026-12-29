import test from 'node:test'
import assert from 'node:assert/strict'
import { upstreamModule } from '../scripts/dsh-test-helpers.mjs'
import { readEvidence } from '../src/quiz-service.js'
import { reviewQueue } from '../src/core/review.js'
import { summarizeAttempts } from '../src/core/outcomes.js'
import { topicMemory } from '../src/core/memory.js'
import { rankParents } from '../src/core/evidence.js'

const { loadClient, makeAttempt, NOW } = await upstreamModule('test/learning-helpers.mjs')
const client = loadClient()
const topic = 'os.vm'

// Stored v1 batches, including two distinct retakes at the same instant.
function deck(quizId, timestamp, attempts = 1) {
  return {
    quizId, title: quizId, courseId: 'os', sessionId: 'lesson', attempts,
    questions: [{ type: 'single', prompt: quizId, options: ['A', 'B'], correct: [0],
      explanation: 'why', knowledgeId: topic, familyId: quizId }],
    history: Array.from({ length: attempts }, (_, i) => ({
      attempt: i + 1, timestamp, assisted: false, outcomes: '1',
    })),
    missed: [], latest: { correct: 1, total: 1, retry: false },
  }
}
const saved = JSON.stringify({ revision: 8, value: [
  deck('later', NOW + 1), deck('second', NOW), deck('first', NOW - 1, 3),
] })
const restart = () => readEvidence({
  readResource: () => JSON.parse(saved),
  read: () => ({ session: { sessionId: 'lesson' } }),
})

test('DSH and desktop replay shuffled projections once per attempt, deferring future scores', () => {
  const attempts = JSON.parse(saved).value.flatMap(q => q.history.map(h => makeAttempt({
    id: q.quizId + '-' + h.attempt, deckId: q.quizId, questionId: 'q0', knowledgeIds: [topic],
    eventSchemaVersion: 2, misconceptionSnapshots: [], variantFamilyId: q.questions[0].familyId,
    submittedAt: h.timestamp, attemptNumber: h.attempt,
  })))
  const replay = (rows, now) => client.callJson('deriveQuizEvidence', rows, now)
  const dsh = replay([...attempts, ...structuredClone(attempts)], NOW)
  assert.equal(dsh.counts.duplicate, 5)
  assert.equal(dsh.future, 1)
  assert.equal(dsh.exposures.length, 5)
  assert.deepEqual(dsh.evidence, replay(attempts.toReversed(), NOW).evidence)
  assert.deepEqual(dsh.evidence.map(e => e.evidenceWeight), [1, 0, 0, 1])
  const events = restart()
  const copies = [...events, ...restart().reverse()]
  const report = summarizeAttempts(copies, [], NOW)
  assert.equal(report.metrics.practice.total, dsh.evidence.filter(e => e.independent).length)
  assert.equal(report.excluded.retry, dsh.counts.excluded)
  assert.deepEqual(report, summarizeAttempts(restart().reverse(), [], NOW))
  assert.deepEqual(topicMemory(copies, [], topic, NOW), topicMemory(restart(), [], topic, NOW))
  assert.equal(summarizeAttempts(copies, [], NOW + 1).metrics.practice.total,
    replay(attempts, NOW + 1).evidence.filter(e => e.independent).length)
})

for (const detail of [{ externalHelp: true }, { hintLevel: 1 }, { solutionSeen: true }]) {
  test('explicit ' + Object.keys(detail)[0] + ' outweighs a conflicting unaided declaration', () => {
    const events = [{ ...restart().find(e => e.quizId === 'second'), ...detail }]
    const [review] = reviewQueue(events, NOW)
    assert.equal(review.status, 'assisted')
    assert.equal(review.dueAt, null)
    assert.equal(rankParents([topic], events, NOW)[0].reason, 'assisted')
    assert.equal(summarizeAttempts(events, [], NOW).excluded.assisted, 1)
    assert.equal(topicMemory(events, [], topic, NOW).independent.total, 0)
  })
}
