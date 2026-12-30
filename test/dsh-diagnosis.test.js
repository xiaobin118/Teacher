import test from 'node:test'
import assert from 'node:assert/strict'
import { quizStore, upstreamModule } from '../scripts/dsh-test-helpers.mjs'
import { readEvidence, runQuiz } from '../src/quiz-service.js'
import { diagnose, diagnoseMisconceptions } from '../src/core/diagnosis.js'

const { loadClient, NOW, sampleDeck, sampleQuestion } = await upstreamModule('test/learning-helpers.mjs')
const topic = 'gd.convergence'
const misconceptionId = 'always-converges'

test('DSH and Teacher replay selected distractors, explicit verification and relapse', () => {
  const client = loadClient()
  const store = quizStore('gd')
  const attempts = []

  function submit(prompt, choice, verify = false) {
    const id = 'quiz-' + attempts.length
    const submittedAt = NOW + attempts.length
    const question = sampleQuestion({
      prompt, knowledgeIds: [topic], variantFamilyId: 'family-' + id,
      ...(verify ? { verificationTargets: [misconceptionId] } : {}),
    })
    // Keep only the second option tagged in both representations.
    for (const i of [0, 2]) delete question.options[i].diagnosis
    const deck = sampleDeck({ id, questions: [question] })
    const selected = [choice]
    attempts.push(client.callJson('buildLearningAttempt', {
      id, deck, question, submittedAt, selected, eventSchemaVersion: 2,
    }))
    const { revision } = runQuiz(store, 'quiz_save', {
      courseId: 'gd', quizId: id, title: deck.title, questions: [{
        type: 'single', prompt, options: question.options.map(o => o.text),
        correct: [question.answer], explanation: question.pitfall,
        knowledgeId: topic, familyId: question.variantFamilyId,
        optionMisconceptions: [null, misconceptionId, null],
        verificationTargets: question.verificationTargets,
      }],
    })
    runQuiz(store, 'quiz_submit', {
      quizId: id, revision, answers: [selected], assisted: false,
    }, () => submittedAt)

    const { retained } = client.callJson('deriveQuizEvidence', attempts.toReversed(), submittedAt)
    assert.equal(retained.length, attempts.length)
    const { evidence, plan } = client.callJson('buildMisconceptionDiagnosisView', retained)
    assert.deepEqual(plan.targets.map(t => t.id), [misconceptionId])
    const events = readEvidence(store)
    const target = plan.targets[0]
    const states = diagnoseMisconceptions(events, submittedAt)
    assert.deepEqual(states, [{
      topic, misconceptionId: target.id, state: target.state,
      supportingEvidenceCount: target.supportingEvidenceCount,
      counterevidenceCount: target.counterevidenceCount, inconclusiveCount: target.inconclusiveCount,
      distinctQuestions: target.distinctQuestions, distinctFamilies: target.distinctFamilies,
      distinctDecks: target.distinctDecks, lastSupportingAt: target.lastSupportingAt,
    }])
    return { evidence, target, suggestions: diagnose(events, submittedAt) }
  }

  const first = submit('学习率过大时，训练最可能怎样？', 1)
  assert.deepEqual(first.evidence.map(e => [e.evidenceType, e.optionIndexes]), [['supporting', [1]]])
  assert.equal(first.target.state, 'suspected')
  assert.deepEqual(first.suggestions, [{ topic, misconceptionId, count: 1, lastAt: NOW, action: 'contrast' }])

  const second = submit('梯度更新反复越过极小值时，训练可能怎样？', 1)
  assert.equal(second.target.supportingEvidenceCount, 2)
  assert.equal(second.target.state, 'needs_verification')
  assert.deepEqual(second.suggestions, [{ topic, misconceptionId, count: 2, lastAt: NOW + 1, action: 'explain' }])

  // Ordinary success is not counterevidence for a specific distractor.
  const ordinary = submit('步长远大于稳定范围时会发生什么？', 0)
  assert.deepEqual(ordinary.suggestions, second.suggestions)
  assert.deepEqual(ordinary.evidence, second.evidence)
  assert.equal(ordinary.target.state, 'needs_verification')

  const check = submit('对 x² 使用步长 2 从 x = 1 开始梯度下降，结果怎样？', 0, true)
  assert.deepEqual(check.suggestions, [])
  assert.equal(check.evidence.at(-1).evidenceType, 'counterevidence')
  assert.equal(check.evidence.at(-1).independent, true)
  assert.equal(check.target.counterevidenceCount, 1)
  assert.equal(check.target.state, 'improving')

  const relapse = submit('迭代误差每步变为原来的 −3 倍，会发生什么？', 1)
  assert.equal(relapse.target.state, 'needs_reassessment')
  assert.deepEqual(relapse.suggestions, [{ ...second.suggestions[0], count: 3, lastAt: NOW + 4 }])

  const failed = submit('更新误差交替变号，绝对值每次翻倍，结果怎样？', 2, true)
  assert.equal(failed.evidence.at(-1).reason, 'verification-incorrect')
  assert.equal(failed.target.inconclusiveCount, 1)
  assert.deepEqual(failed.suggestions, relapse.suggestions)

  const same = submit('迭代 x ← −2x，初值非零，结果怎样？', 1, true)
  assert.equal(same.evidence.at(-1).reason, 'same-question')
  assert.equal(same.target.supportingEvidenceCount, 4)
  assert.equal(same.target.inconclusiveCount, 2)
})
