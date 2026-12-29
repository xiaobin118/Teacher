import test from 'node:test'
import assert from 'node:assert/strict'
import { createTeacher } from '../src/service.js'
import { readerChat } from '../src/adapters/reader-chat.js'

test('reader sends only an optional teaching hint as independent quiz evidence changes', async () => {
  let now = Date.UTC(2026, 0, 1)
  const courses = new Map(), resources = new Map()
  const run = createTeacher({
    read: id => courses.get(id) ?? null,
    commit(_, transition) {
      courses.set(transition.session.courseId, transition)
      return transition
    },
    readResource: key => resources.get(key) ?? null,
    writeResource(key, revision, value) {
      const saved = { revision: revision + 1, value }
      resources.set(key, saved)
      return saved
    },
  }, { now: () => now, newId: () => 'private-session' })

  const courseId = 'private-course', topic = 'private-topic'
  const { sessionId } = await run('start', { courseId, goal: 'private-goal' })
  const owner = { courseId, sessionId }, unit = { ...owner, unitId: 'u1' }
  const book = { ...owner, kind: 'textbook', title: 'private-book', content: '# Loops\nA loop visits each element.' }
  const { token } = await run('curriculum_preview', book)
  await run('curriculum_apply', { ...book, token, reviewed: true })
  await run('curriculum_update', { ...unit, revision: 0, topic })
  await run('reasoning_submit', { ...owner, topic, revision: 0, share: false,
    question: 'private-question', answer: 'private-reflection' })

  async function practice(quizId, prompt, choice) {
    now++
    const { revision } = await run('quiz_save', { courseId, quizId, title: 'private-quiz', questions: [{
      type: 'single', knowledgeId: topic, familyId: quizId, role: 'practice', prompt,
      options: ['Yes', 'No'], correct: [0], explanation: 'private-solution',
    }] })
    await run('quiz_submit', { quizId, revision, answers: [[choice]], assisted: false })
  }

  const sent = []
  const chat = readerChat(run, {
    env: { TEACHER_CHAT: '1', TEACHER_API_MODEL: 'test', TEACHER_API_KEY: 'private-key',
      TEACHER_API_URL: 'https://ai.example.org/v1/chat/completions' },
    fetch: async (_, { body }) => {
      sent.push(body)
      return Response.json({ choices: [{ message: { content: 'ok' } }] })
    },
  })
  const question = 'Explain the loop.'
  async function ask(options = {}) {
    const before = sent.length
    await chat.reply({ ...unit, offset: 0, mode: 'model', question, history: [], ...options })
    assert.equal(sent.length, before + 1)
    const body = sent.at(-1)
    assert.doesNotMatch(body, /private-|courseId|sessionId|unitId|recentMiss|familyId|quizId|reviewedAt|empty list|break statement/)
    const { messages } = JSON.parse(body)
    assert.deepEqual(messages.map(m => m.role), ['system', 'user'])
    const payload = JSON.parse(messages.at(-1).content)
    const { teachingHint, ...base } = payload
    assert.deepEqual(base, { title: 'Loops', material: book.content, question })
    if (!options.personalize) assert.ok(!Object.hasOwn(payload, 'teachingHint'))
    return teachingHint
  }

  await ask()
  const original = sent.at(-1)
  assert.match(await ask({ personalize: true }), /independent/i)
  await practice('private-empty', 'Does a for loop skip its body for an empty list?', 1)
  assert.match(await ask({ personalize: true }), /contrast/i)
  await ask({ personalize: false })
  assert.equal(sent.at(-1), original)

  await practice('private-break', 'Can a break statement end a loop early?', 0)
  assert.equal((await run('learner_profile', unit)).decision.action, 'near')
  assert.match(await ask({ personalize: true }), /variation/i)
  now += 7 * 86_400_000
  assert.equal((await run('learner_profile', unit)).decision.action, 'retention')
  assert.match(await ask({ personalize: true }), /delayed recall/i)
})
