import test from 'node:test'
import assert from 'node:assert/strict'
import { pageRequest, publicAddress, siteTarget } from '../src/site-fetch.js'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { readerChat } from '../src/adapters/reader-chat.js'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('explicit fetch only accepts a public HTTPS name and a pinned public IPv4 address', () => {
  for (const url of ['http://courses.edu', 'https://localhost/', 'https://0x7f000001/', 'https://[::1]/',
    'https://site.edu:9443/', 'https://site.edu/?token=private', 'https://user@site.edu/']) {
    assert.throws(() => siteTarget(url), { code: 'invalid' })
  }
  assert.equal(siteTarget('https://cs336.stanford.edu').hostname, 'cs336.stanford.edu')
  for (const ip of ['::1', '127.1.1.1', '10.0.0.1', '169.254.169.254', '100.64.0.2', '172.31.4.1',
    '192.168.0.2', '224.0.0.1', '0.0.0.0', '192.0.2.9', '198.18.0.1']) assert.equal(publicAddress(ip), false, ip)
  assert.equal(publicAddress('8.8.8.8'), true)
})

test('website preview freezes normalized rows with canonical anchors and never keeps scripts', async t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-site-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const run = createTeacher(createDesktopStore(root))
  const courseId = 'cs'
  const { sessionId } = await run('start', { courseId, goal: 'Learn' })
  const fields = { courseId, sessionId, kind: 'website', title: 'CS', url: 'https://course.edu/spring/',
    content: '<h1>Systems</h1><h2>Memory</h2><p>TLB <a href="a.pdf">Notes</a></p><script>badCode()</script><h2>Cache</h2><p>LRU</p>' }
  const { token } = await run('curriculum_preview', fields)
  const saved = await run('curriculum_apply', { ...fields, token, reviewed: true })
  assert.equal(saved.units.length, 2)
  const page = await run('curriculum_unit', { courseId, unitId: 'u1' })
  assert.equal(page.links[0].url, 'https://course.edu/spring/a.pdf')
  assert.match(page.text, /TLB/)
  assert.doesNotMatch(page.text, /badCode|LRU/)
  const chat = readerChat(run, { env: {} })
  for (const [unitId, question, absent] of [['u1', 'LRU', 'TLB'], ['u2', 'TLB', 'LRU']]) {
    const query = { courseId, sessionId, unitId, question, mode: 'local', history: [] }
    assert.match((await chat.reply(query)).answer, /未匹配/)
    const { sources } = await chat.reply({ ...query, scope: 'course' })
    assert.equal(sources.length, 1)
    assert.equal(sources[0].scope, 'course')
    assert.ok(sources[0].text.includes(question))
    assert.ok(!sources[0].text.includes(absent))
    // The course title on line 1 belongs to the source but not to either unit.
    const { line, endLine, text } = sources[0]
    assert.equal(text, ['Systems', 'Memory', 'TLB Notes', 'Cache', 'LRU'].slice(line - 1, endLine).join('\n'))
    assert.equal(endLine, unitId === 'u1' ? 5 : 3)
  }
  await assert.rejects(run('curriculum_preview', { ...fields, url: 'file:///x' }), { code: 'invalid' })
})

test('public repository links request only the README without forwarding credentials', () => {
  const request = pageRequest('https://github.com/org/Example.git?tab=readme#usage')
  assert.equal(request.url.href, 'https://api.github.com/repos/org/Example/readme')
  assert.equal(request.repo, 'org/Example')
  assert.equal(pageRequest('https://github.com.example.com/org/project').repo, undefined)
  assert.throws(() => pageRequest('https://github.com/org/project?token=private'))
})
