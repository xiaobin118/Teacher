import test from 'node:test'
import assert from 'node:assert/strict'
import { quizStore, upstreamModule } from '../scripts/dsh-test-helpers.mjs'
import { readEvidence, runQuiz } from '../src/quiz-service.js'
import { diagnose } from '../src/core/diagnosis.js'

const { loadClient, NOW, sampleDeck, sampleQuestion } = await upstreamModule('test/learning-helpers.mjs')
const topic = 'gd.convergence'
const misconceptionId = 'always-converges'

test('DSH targeted verification and Teacher topic suggestions follow different evidence lifetimes', () => {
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
    const deck = sampleDeck({ id, questions: [question] })
    const selected = [choice]
    attempts.push(client.callJson('buildLearningAttempt', {
      id, deck, question, submittedAt, selected, eventSchemaVersion: 2,
    }))
    const { revision } = runQuiz(store, 'quiz_save', {
      courseId: 'gd', quizId: id, title: deck.title, questions: [{
        type: 'single', prompt, options: question.options.map(o => o.text),
        correct: [question.answer], explanation: question.pitfall,
        knowledgeId: topic, familyId: question.variantFamilyId, misconceptionId,
      }],
    })
    runQuiz(store, 'quiz_submit', {
      quizId: id, revision, answers: [selected], assisted: false,
    }, () => submittedAt)

    const { retained } = client.callJson('deriveQuizEvidence', attempts.toReversed(), submittedAt)
    assert.equal(retained.length, attempts.length)
    const { evidence, plan } = client.callJson('buildMisconceptionDiagnosisView', retained)
    assert.deepEqual(plan.targets.map(t => t.id), [misconceptionId])
    return { evidence, target: plan.targets[0], suggestions: diagnose(readEvidence(store), submittedAt) }
  }

  const first = submit('学习率过大时，训练最可能怎样？', 1)
  assert.deepEqual(first.evidence.map(e => [e.evidenceType, e.optionIndexes]), [['supporting', [1]]])
  assert.equal(first.target.state, 'suspected')
  assert.deepEqual(first.suggestions, [{ topic, misconceptionId, count: 1, lastAt: NOW, action: 'contrast' }])

  const second = submit('梯度更新反复越过极小值时，训练可能怎样？', 1)
  assert.equal(second.target.supportingEvidenceCount, 2)
  assert.equal(second.target.state, 'needs_verification')
  assert.deepEqual(second.suggestions, [{ topic, misconceptionId, count: 2, lastAt: NOW + 1, action: 'explain' }])

  // Teacher retires suggestions after a fresh unaided success. DSH requires
  // a verification target before a success can counter a specific hypothesis.
  const ordinary = submit('步长远大于稳定范围时会发生什么？', 0)
  assert.deepEqual(ordinary.suggestions, [])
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
  assert.deepEqual(relapse.suggestions, [{ ...first.suggestions[0], lastAt: NOW + 4 }])
})
