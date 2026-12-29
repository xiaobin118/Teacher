import assert from 'node:assert/strict'
import test from 'node:test'
// The pinned npm package ships this harness alongside its generated client bundle.
import { loadClient, NOW } from '../node_modules/dsh-quiz-tutorial/test/learning-helpers.mjs'
import {
  advanceTutorial, planPath, startTutorial, tutorialActions, tutorialLesson, tutorialNext,
  validateTutorialReplay,
} from '../src/core/index.js'

const { call, callJson } = loadClient()

for (const topic of ['mutex', 'os.tlb', 'attention.gqa', 'other']) {
  test('npm 3.5.0 matches both lesson languages, transitions and replay for ' + topic, () => {
    const input = {
      sessionId: 'tut-001', courseId: 'os', goal: 'Explain the mechanism',
      topicKnowledgeIds: [topic], materialRefs: [],
    }
    const rubric = {
      claim: 'Claim', observed: 'Observation', explanation: 'Explanation', missing: 'Step',
      misconception: '', inconclusive: false, knowledgeIds: [topic],
    }
    const actions = [
      'respond', { type: 'review', decision: 'correct', rubric }, 'counterexample', 'hint',
      'example', 'ask', 'selfExplain', 'respond', { type: 'review', decision: 'confirm', rubric },
      { type: 'prerequisite', knowledgeId: 'intro' }, 'respond', { type: 'review', decision: 'reject' },
      'hint', 'hint', 'verify', 'pause', 'resume', 'summarize', 'finish',
    ]
    let original = callJson('startTutorial', input, NOW)
    let current = startTutorial(input, NOW)
    const originalEvents = []
    const currentEvents = []
    for (let i = 0; i <= actions.length; i++) {
      assert.equal(original.ok, true)
      assert.deepEqual(current, original, 'transition at revision ' + (i + 1))
      originalEvents.push(original.event)
      currentEvents.push(current.event)
      assert.equal(validateTutorialReplay(original.session, originalEvents), true)
      assert.equal(call('validateTutorialReplay', current.session, currentEvents), true)
      assert.deepEqual(tutorialActions(current.session), callJson('tutorialActions', original.session))
      assert.equal(tutorialNext(current.session), call('tutorialNext', original.session))
      for (const english of [false, true]) {
        assert.equal(tutorialLesson(current.session, english), call('tutorialLesson', original.session, english))
      }
      if (i === actions.length) break
      const step = actions[i]
      const action = { revision: i + 1, ...(typeof step === 'string' ? { type: step } : step) }
      original = callJson('advanceTutorial', original.session, action, NOW + i + 1)
      current = advanceTutorial(current.session, action, NOW + i + 1)
    }
    const tampered = structuredClone(originalEvents)
    // A response before any examples or hints cannot have exposed the solution.
    tampered[1].payload.exposed = true
    assert.equal(validateTutorialReplay(original.session, tampered), false)
    assert.equal(call('validateTutorialReplay', current.session, tampered), false)
  })
}

test('npm 3.5.0 agrees on shortest paths, study order and diagnostics across seeded graphs', () => {
  let seed = 142263
  function pick(limit) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor(seed / 0x100000000 * limit)
  }
  const statuses = new Set()
  for (let i = 0; i < 32; i++) {
    const nodes = Array.from({ length: 10 }, (_, n) => ({
      id: 'id' + n, prerequisites: Array.from({ length: pick(4) }, () => 'id' + pick(12)),
    }))
    if (pick(2)) nodes.push({ id: 'id' + pick(10), prerequisites: [] })
    const { rows } = call('buildKnowledgeGraph', [{ knowledgeGraph: nodes }])
    const index = call('buildRelationIndex', rows)
    for (let j = 0; j < 4; j++) {
      const goal = 'id' + pick(13)
      const start = pick(2) ? 'id' + pick(11) : null
      const expected = callJson('knowledgePath', index, start, goal)
      assert.deepEqual(planPath(nodes, goal, start), expected, 'graph ' + i + ', query ' + j)
      statuses.add(expected.status)
    }
  }
  assert.deepEqual([...statuses].sort(), ['ok', 'unknown', 'unreachable', 'unsafe'])
})
