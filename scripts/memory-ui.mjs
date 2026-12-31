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
  await run('graph_save', { revision: 0, nodes: [
    { id: 'os.page', label: '虚拟页与物理页框' },
    { id: topic, label: '地址转换缓存', prerequisites: ['os.page'] },
  ] })
  await run('start', { courseId: 'systems', goal: '操作系统中的分页机制' })
  async function attempt(courseId, quizId, role, correct, knowledgeId = topic) {
    const { revision } = await run('quiz_save', { courseId, quizId, title: 'PRIVATE title', questions: [{
      type: 'single', prompt: 'PRIVATE ' + quizId, options: ['PRIVATE A', 'PRIVATE B'], correct: [0],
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
  assert.deepEqual(errors, [])
  console.log('Passed lightweight learning history and on-demand evidence, review rationale and source dates')
} finally {
  await browser?.close()
  server?.close()
  rmSync(root, { recursive: true, force: true })
}
