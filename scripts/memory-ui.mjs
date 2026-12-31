import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { startWorkspace } from '../src/web.js'

const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-memory-'))
const day = 86400000
let clock = Date.UTC(2026, 8, 1, 2)
const run = createTeacher(createDesktopStore(root), { now: () => clock })
const channel = process.env.TEACHER_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
let browser, server
try {
  const topic = 'os.tlb'
  const prompt = '一个虚拟页可以映射到哪个物理页框？'
  await run('graph_save', { revision: 0, nodes: [
    { id: 'os.page', label: '虚拟页与物理页框' },
    { id: topic, label: '地址转换缓存', prerequisites: ['os.page'] },
  ] })
  await run('start', { courseId: 'systems', goal: '操作系统中的分页机制' })
  async function attempt(courseId, quizId, role, correct, knowledgeId = topic) {
    const { revision } = await run('quiz_save', { courseId, quizId, title: 'PRIVATE title', questions: [{
      type: 'single', prompt: quizId === 'page-check' ? prompt : 'PRIVATE ' + quizId,
      options: ['PRIVATE A', 'PRIVATE B'], correct: [0],
      ...(quizId === 'page-check' && { optionMisconceptions: [null, 'page-frame'] }),
      ...(quizId === 'recent-0' && { verificationTargets: ['page-frame'] }),
      explanation: 'PRIVATE explanation', role, familyId: 'family.' + quizId, knowledgeId,
    }] })
    await run('quiz_submit', { quizId, revision, answers: [[correct ? 0 : 1]], assisted: false })
  }
  server = await startWorkspace(run, { env: {} })
  browser = await chromium.launch({ channel, headless: true })
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } })
  const errors = [], calls = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', req => {
    if (req.url().endsWith('/api/topic_memory')) calls.push(req.postDataJSON())
  })
  page.setDefaultTimeout(12000)
  async function capture(name) {
    if (!process.env.TEACHER_GUIDE) return
    mkdirSync(process.env.TEACHER_GUIDE, { recursive: true })
    await page.screenshot({ path: join(process.env.TEACHER_GUIDE, name + '.png'), animations: 'disabled' })
  }
  await page.goto(server.url)
  await page.waitForSelector('#learning-home [data-flow-stage]')
  assert.equal(await page.locator('.flow-memory').count(), 0)
  await attempt('systems', 'bus-intro', 'practice', true, 'os.bus')
  await attempt('systems', 'translation', 'practice', true)
  clock += 8 * day
  await run('start', { courseId: 'architecture', goal: '解释虚拟地址如何转换为物理地址' })
  await attempt('architecture', 'mapping', 'practice', true, 'os.page')
  clock += 60000
  await attempt('architecture', 'page-check', 'retention', false)
  await page.reload()
  const home = '#learning-home .flow-memory'
  await page.waitForSelector(home)
  const summary = await page.innerText(home)
  assert.match(summary, /学过.*虚拟页与物理页框/)
  assert.match(summary, /上次学到.*地址转换缓存/)
  assert.doesNotMatch(summary, /PRIVATE|family\.|page-check|os\.bus|掌握|%/)
  await page.waitForSelector('.course-link')
  await capture('memory')
  await page.click('#learning-home [data-launch-open=lesson]')
  await page.waitForSelector('#lesson .flow-memory')
  assert.equal(await page.innerText('#lesson .flow-memory'), summary)
  assert.deepEqual(calls, [])

  await page.setViewportSize({ width: 1320, height: 1100 })
  await page.click('nav [data-page=review]')
  await page.click('.rv-item[data-topic="os.tlb"] [data-review-action=memory]')
  await page.waitForSelector('#memory[data-memory-state=lapsed]')
  assert.deepEqual(calls, [{ topic }])
  assert.equal(await page.locator('.memory-history li').count(), 2)
  assert.match(await page.innerText('.memory-review'), /至少隔一天/)
  assert.match(await page.innerText('.memory-review'), /architecture.*page-check/)
  assert.equal(await page.getAttribute('.memory-review time', 'datetime'), new Date(clock).toISOString())
  assert.match(await page.innerText('.memory-history'), /第 1 题/)
  assert.doesNotMatch(await page.innerText('#memory'), /PRIVATE|family\./)
  const expand = async () => {
    await page.click('.memory-basis > summary')
    await page.waitForSelector('.memory-basis[open]')
  }
  await expand()
  assert.match(await page.innerText('[data-basis=latest]'), /延迟复测.*|最近独立首答/)
  assert.match(await page.innerText('[data-basis=prior]'), /systems.*translation.*第 1 题/)
  assert.match(await page.innerText('.memory-basis'), /未校准/)
  await page.click('.memory-hypothesis > summary')
  assert.match(await page.innerText('[data-basis=support]'), /architecture.*page-check/)
  assert.deepEqual(calls, [{ topic }])
  await capture('memory-basis')
  await page.setViewportSize({ width: 360, height: 740 })
  assert.ok(await page.locator('.memory-body').evaluate(node => node.scrollWidth <= node.clientWidth))
  await page.setViewportSize({ width: 1320, height: 1100 })
  await page.click('.memory-basis > summary')
  await page.locator('.memory-source button').first().click()
  await page.waitForSelector('.memory-source:has-text("family.page-check")')
  await capture('memory-detail')
  await page.setViewportSize({ width: 360, height: 740 })
  assert.ok(await page.locator('#memory').evaluate(node => node.scrollWidth <= node.clientWidth))
  assert.ok(await page.locator('.memory-body').evaluate(node => node.scrollWidth <= node.clientWidth))
  await page.keyboard.press('Escape')
  await page.reload()
  await page.waitForSelector(home)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)

  const edits = []
  page.on('request', req => {
    if (req.url().endsWith('/api/quiz_topic_save')) edits.push(req.postDataJSON())
  })
  const desktop = { width: 1320, height: 1100 }
  const mobile = { width: 360, height: 740 }
  const check = page.locator('#memory .memory-history li').filter({ hasText: 'page-check' })
  const target = page.locator('#memory input[data-topic-target]')
  async function reviewTopic(id, state) {
    await page.setViewportSize(desktop)
    await page.click('nav [data-page=review]')
    await page.click('.rv-item[data-topic="' + id + '"] [data-review-action=memory]')
    await page.waitForSelector('#memory[data-topic="' + id + '"][data-memory-state=' + state + ']')
  }
  async function editMapping() {
    await check.locator('[data-topic-edit]').click()
    await page.locator('#memory [data-topic-prompt]').filter({ hasText: prompt }).waitFor()
    assert.doesNotMatch(await page.innerText('#memory'), /PRIVATE/)
  }
  await reviewTopic(topic, 'lapsed')
  await page.setViewportSize(mobile)
  await editMapping()
  await target.fill('os.page')
  for (const selector of ['#memory', '.memory-body']) {
    assert.ok(await page.locator(selector).evaluate(node => node.scrollWidth <= node.clientWidth))
  }
  await page.click('#memory [data-topic-cancel]')
  await target.waitFor({ state: 'hidden' })
  assert.deepEqual(edits, [])
  await editMapping()
  await target.fill('os.page')
  await page.setViewportSize(desktop)
  await target.scrollIntoViewIfNeeded()
  await capture('memory-correction')
  await page.click('#memory [data-topic-save]')
  await page.waitForSelector('#memory[data-topic="os.page"][data-memory-state=initial]')
  assert.equal(edits.length, 1)
  // The new baseline is one minute old, so the miss is no longer a delayed test.
  assert.match(await check.innerText(), /复测间隔不足/)
  assert.match(await page.innerText('.memory-history'), /mapping/)
  assert.equal((await run('topic_memory', { topic })).history.length, 1)
  await page.reload()
  await page.waitForSelector(home)
  assert.match(await page.innerText(home), /上次学到.*虚拟页与物理页框/)
  assert.doesNotMatch(await page.innerText(home), /地址转换缓存|PRIVATE/)

  await reviewTopic('os.page', 'initial')
  await page.setViewportSize(mobile)
  await editMapping()
  await page.click('#memory [data-topic-restore]')
  await page.waitForSelector('#memory[data-topic="os.tlb"][data-memory-state=lapsed]')
  assert.equal(edits.length, 2)
  assert.match(await check.innerText(), /延迟复测/)
  assert.equal(await page.locator('.memory-history li').count(), 2)
  assert.equal((await run('topic_memory', { topic: 'os.page' })).history.length, 1)
  await page.reload()
  await page.waitForSelector(home)
  assert.equal(await page.innerText(home), summary)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  // More than one page of evidence. Even an older item can still be edited,
  // but an intervening write must force the learner to recheck the mapping.
  clock += day
  for (let i = 0; i < 12; i++) await attempt('architecture', 'recent-' + i, 'practice', true)
  await reviewTopic(topic, 'initial')
  await expand()
  await page.click('.memory-hypothesis > summary')
  assert.match(await page.innerText('[data-basis=counter]'), /recent-0/)
  assert.match(await page.innerText('[data-basis=support]'), /page-check/)
  assert.equal(await check.count(), 0)
  await page.click('#memory [data-history-more]')
  await editMapping()
  await target.fill('虚拟页与物理页框')
  await attempt('architecture', 'other-tab', 'practice', true, 'os.bus')
  await page.click('#memory [data-topic-save]')
  await page.waitForSelector('#memory [data-topic-notice]:has-text("已重新读取")')
  assert.equal(edits.at(-1).target, 'os.page')
  assert.equal((await run('topic_memory', { topic: 'os.page' })).history.length, 1)
  await page.keyboard.press('Escape')
  clock += 60000
  await attempt('architecture', 'early-pass', 'practice', true)
  await reviewTopic(topic, 'initial')
  await expand()
  assert.match(await page.innerText('[data-basis=review]'), /recent-0/)
  assert.match(await page.innerText('[data-basis=latest]'), /early-pass/)
  await page.keyboard.press('Escape')
  clock += 31 * day
  await reviewTopic(topic, 'initial')
  assert.match(await page.innerText('.memory-limit'), /超过 30 天/)
  assert.equal(await page.locator('.memory-hypothesis').count(), 0)
  assert.deepEqual(errors, [])
  console.log('Passed learning history, evidence, review rationale and topic correction, cancellation and restoration')
} finally {
  await browser?.close()
  server?.close()
  rmSync(root, { recursive: true, force: true })
}
