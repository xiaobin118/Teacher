import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'

// With no input, run the full acceptance path offline. A network fetch needs
// an explicit HTTPS course page. Saved HTML can still be supplied by path.
const source = process.argv[2]
const remote = source?.startsWith('https://')
const fixture = '<h1>Language modeling</h1>' + Array.from({ length: 10 }, (_, index) =>
  '<h2>' + (index ? 'Lecture ' + (index + 1) : 'Tokenization') + '</h2>' +
  '<p>Practice and <a href="lecture-' + index + '.pdf">slides</a></p>').join('')
const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-acceptance-'))
try {
  let time = Date.UTC(2026, 0, 1)
  const run = (...args) => createTeacher(createDesktopStore(root), { now: () => time })(...args)
  const courseId = 'course-acceptance'
  const { sessionId } = await run('start', { courseId, goal: 'Language modeling from scratch' })
  const owner = { courseId, sessionId }
  const url = remote ? source : 'https://example.org/course/'
  const content = remote ? (await run('site_fetch', { url })).content : source ? readFileSync(source, 'utf8') : fixture
  const fields = { ...owner, title: 'Language modeling', url, content, kind: 'website' }
  const preview = await run('curriculum_preview', fields)
  assert.ok(preview.units.length >= 10)
  const official = await run('curriculum_apply', { ...fields, token: preview.token, reviewed: true })
  assert.equal(official.track, 'official')
  const units = official.units
  const links = units.flatMap(u => u.links)
  assert.ok(links.length > 5)
  assert.ok(links.every(l => /^https?:/.test(l.url)))
  for (const u of units) {
    const page = await run('curriculum_unit', { ...owner, unitId: u.id })
    assert.ok(page.text && page.line === u.line && page.digest === official.digest)
  }
  const unitId = units.at(-1).id
  await run('curriculum_update', { ...owner, unitId, starred: true, revision: 0 })
  const personal = await run('curriculum_update', { ...owner, track: 'personal', revision: 1 })
  assert.equal(personal.units[0].id, unitId)
  await run('curriculum_update', { ...owner, unitId, completed: true, revision: 2 })
  await run('curriculum_update', { ...owner, track: 'official', revision: 3 })
  const reopened = await run('curriculum_open', owner)
  assert.deepEqual(reopened.units.map(u => u.title), preview.units.map(u => u.title))
  assert.equal(reopened.units.at(-1).completed, true)

  // Find the actual lecture even if the website changes its order.
  const lecture = reopened.units.find(u => /\btokeni[sz]ation\b/i.test(u.title))
  assert.ok(lecture, 'Expected a tokenization lecture in the course schedule')
  const target = { ...owner, unitId: lecture.id }
  const topic = 'course.tokenization'
  await run('graph_save', { revision: 0, nodes: [{ id: topic, label: 'Tokenization' }] })
  const mapped = await run('curriculum_update', { ...target, topic, revision: reopened.revision })
  assert.deepEqual((await run('curriculum_map', target)).order, [topic])
  const label = 'Tokenization notes'
  const { suggestions } = await run('curriculum_suggest', { ...owner, label })
  assert.ok(suggestions.some(s => s.unitId === lecture.id && s.reason))
  const supplement = { label, url: 'https://example.org/tokenization-notes' }
  await run('curriculum_link', { ...target, ...supplement, action: 'add', revision: mapped.revision })
  const linked = await run('curriculum_open', owner)
  await run('curriculum_update', { ...owner, focus: lecture.id, revision: linked.revision })
  assert.deepEqual((await run('context', { courseId })).study, { unitId: lecture.id, track: 'official', topic })
  assert.equal(linked.digest, official.digest)
  assert.deepEqual(linked.units.find(u => u.id === lecture.id).links,
    [...lecture.links, { ...supplement, personal: true, kind: 'reading' }])

  async function attempt(role, familyId, prompt, options, explanation, answer) {
    time += 60_000
    const quizId = 'bpe-' + role
    const question = { type: 'single', knowledgeId: topic, role, familyId, prompt, options, explanation, correct: [0] }
    await run('quiz_save', { courseId, quizId, title: 'BPE ' + role, questions: [question] })
    const { revision, questions } = await run('quiz_open', { quizId })
    assert.equal(Object.hasOwn(questions[0], 'correct'), false)
    const result = await run('quiz_submit', { quizId, revision, answers: [[answer]], assisted: false })
    assert.deepEqual(result.latest, { correct: Number(answer === 0), total: 1, retry: false })
    assert.equal(result.feedback[0].assisted, false)
  }
  const profile = () => run('learner_profile', target)
  const evaluation = () => run('curriculum_evaluation', owner)
  assert.equal((await profile()).decision.reason, 'unverified')
  await attempt('practice', 'pair-selection', 'Which pair does BPE training merge first?',
    ['Most frequent adjacent pair', 'First pair in the text'], 'BPE counts adjacent pairs.', 1)
  const missed = await profile()
  assert.deepEqual(missed.evidence.independent, { correct: 0, total: 1 })
  assert.deepEqual(missed.decision, { action: 'example', reason: 'miss', target: topic })
  assert.equal((await evaluation()).comparable, 0)

  const notebook = { ...owner, topic }
  const draft = await run('reasoning_submit', { ...notebook, revision: 0, share: false,
    question: 'Private question', answer: 'Private draft' })
  assert.deepEqual(await run('reasoning_pending', notebook), { item: null })
  const response = { question: 'Why that pair?', answer: 'I chose the leftmost pair.' }
  const { id } = await run('reasoning_submit', { ...notebook, revision: draft.revision, share: true, ...response })
  const pending = await run('reasoning_pending', notebook)
  assert.deepEqual(pending.item, { id, topic, ...response })
  const proposal = await run('reasoning_propose', { ...notebook, id, revision: pending.revision,
    hypothesis: 'May be using position instead of frequency.', evidence: 'leftmost pair',
    suggestion: 'Count adjacent pairs before merging.' })
  assert.deepEqual((await profile()).decision, missed.decision)
  time += 60_000
  await run('reasoning_review', { ...notebook, id, revision: proposal.revision, action: 'accept' })
  const reviewed = await run('reasoning_list', notebook)
  assert.equal(reviewed.items.find(row => row.id === id).status, 'accepted')
  assert.deepEqual(await run('reasoning_pending', notebook), { item: null })
  const reflection = await profile()
  assert.deepEqual(reflection.decision, { action: 'discuss', reason: 'reflection', target: topic })
  assert.deepEqual(reflection.evidence, missed.evidence)

  await attempt('near', 'pair-counts', 'For symbols a b c b c, which pair wins the first merge?',
    ['b c', 'a b'], 'b c occurs twice. Every other pair occurs once.', 0)
  const result = await profile()
  assert.deepEqual(result.evidence.independent, { correct: 1, total: 2 })
  assert.deepEqual(result.evidence.near, { correct: 1, total: 1 })
  assert.deepEqual(result.decision, { action: 'near', reason: 'variation', target: topic })
  const report = await evaluation()
  assert.equal(report.comparable, 1)
  assert.equal(report.improving, 1)
  assert.equal(report.excluded, 0)
  assert.doesNotMatch(JSON.stringify([reflection, result, report, await run('context', { courseId })]),
    /Private question|Private draft|Why that pair|leftmost pair|using position|Count adjacent pairs|which pair wins/)
  console.log({ courseId, units: units.length, links: links.length, warnings: preview.warnings,
    topic, unitId: lecture.id, independent: result.evidence.independent, decision: result.decision, report })
} finally {
  rmSync(root, { recursive: true, force: true })
}
