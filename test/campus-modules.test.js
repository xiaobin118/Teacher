import test from 'node:test'
import assert from 'node:assert/strict'
import { campusApi } from '../web/campus-api.js'
import { campusLabels, initialSelection, pageBody, progressSelection, safeLink } from '../web/campus-model.js'

test('draft is ownerless and failed import retries with fresh preview in the same course', async () => {
  const input = { kind: 'textbook', title: '讲义', content: '第一课' }
  const owner = { courseId: 'new', sessionId: 'session' }
  const calls = [], created = []
  let previews = 0
  const api = campusApi({
    newCourseId: () => 'new',
    onCreated: result => created.push(result),
    async call(name, args) {
      calls.push([name, args])
      if (name === 'start') return owner
      if (name === 'curriculum_preview') return { token: String(++previews) }
      if (name === 'curriculum_apply' && previews === 1) throw Error('busy')
    },
  })
  await api.draft(input)
  await assert.rejects(api.apply(input), /busy/)
  await api.apply(input)
  assert.deepEqual(created, [owner])
  assert.deepEqual(calls, [
    ['curriculum_draft', input],
    ['start', { courseId: 'new', goal: input.title }],
    ['curriculum_preview', { ...owner, ...input }],
    ['curriculum_apply', { ...owner, ...input, token: '1', reviewed: true }],
    ['curriculum_preview', { ...owner, ...input }],
    ['curriculum_apply', { ...owner, ...input, token: '2', reviewed: true }],
  ])
})

test('a preview in an existing course keeps its own token and session', async () => {
  const calls = []
  const owner = { courseId: 'c', sessionId: 's' }
  const api = campusApi({ ...owner, call(name, args) {
    calls.push([name, args])
    return { token: 'reviewed' }
  } })
  const input = { title: 'A', content: 'B' }
  const preview = await api.draft(input)
  await api.apply(input, preview.token)
  assert.deepEqual(calls, [
    ['curriculum_preview', { ...owner, ...input }],
    ['curriculum_apply', { ...owner, ...input, token: 'reviewed', reviewed: true }],
  ])
})

test('changes cannot override the current owner, revision or link target', async () => {
  const owner = { courseId: 'c', sessionId: 's' }
  const api = campusApi({ ...owner, call: (name, args) => [name, args] })
  const change = { courseId: 'other', sessionId: 'other', revision: 42, unitId: 'u2' }
  assert.deepEqual(await api.update(3, change), ['curriculum_update', { ...owner, revision: 3, unitId: 'u2' }])
  assert.deepEqual(await api.link(3, 'u1', change), ['curriculum_link', { ...owner, revision: 3, unitId: 'u1' }])
})

test('progress sync accepts newer completion but leaves unrelated concurrent edits for explicit reload', () => {
  const units = [{ id: 'u1', completed: true }, { id: 'u2', topic: 't', starred: false, links: [] }]
  const data = { revision: 4, track: 'personal', focus: 'u1', units }
  assert.equal(initialSelection(data, 'u2'), units[1])
  assert.equal(initialSelection(data), units[0])
  assert.equal(initialSelection(data, 'missing'), units[1])
  const next = { ...data, revision: 5, units: [units[0], { ...units[1], completed: true }] }
  assert.equal(progressSelection(data, next, 'u2'), next.units[1])
  for (const change of [{ revision: 4 }, { revision: 3 }, { track: 'official' }, { focus: 'u2' },
    { units: [units[0]] }, { units: [...units].reverse() }]) {
    assert.equal(progressSelection(data, { ...next, ...change }, 'u2'), undefined)
  }
  for (const change of [{ topic: 'other' }, { starred: true }, { links: [{ url: 'https://example.org' }] }]) {
    const edited = { ...next, units: [{ ...units[0], ...change }, next.units[1]] }
    assert.equal(progressSelection(data, edited, 'u2'), undefined)
  }
})

test('page hides only a duplicate opening heading with remaining text', () => {
  const source = '## 第一课 ###\n\n  代码\n'
  assert.equal(pageBody(source, '第一课', 0), '  代码\n')
  assert.equal(pageBody(source, '第一课', 10), source)
  assert.equal(pageBody(source, '第二课', 0), source)
  for (const text of ['# 第一课\n', '    # 第一课\ntext', '<h1>第一课</h1>\ntext']) {
    assert.equal(pageBody(text, '第一课', 0), text)
  }
})

test('campus links reject credentials and non-web protocols, labels preserve original content', () => {
  for (const raw of ['https://user:pw@example.org/', 'file:///tmp', 'javascript:void(0)', '/relative']) {
    assert.equal(safeLink(raw), undefined)
  }
  assert.equal(safeLink('https://example.org/').hostname, 'example.org')
  const { localize, lines } = campusLabels('en')
  assert.equal(localize('讲义原文'), '讲义原文')
  assert.equal(lines({ line: 3, endLine: 4 }), 'Source lines 3–4')
  assert.match(localize('已将 350 个单元合并为 300 个，保留每组首个标题和完整行范围。'), /^350 units/)
})
