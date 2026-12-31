import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { startWorkspace } from '../src/web.js'

const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-insights-'))
let clock = Date.UTC(2026, 8, 1, 2)
const run = createTeacher(createDesktopStore(root), { now: () => clock })
const channel = process.env.TEACHER_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
let browser, server
try {
  const courseId = 'optimization'
  const { sessionId } = await run('start', { courseId, goal: '判断梯度下降的收敛条件' })
  await run('start', { courseId: 'empty', goal: '暂无练习' })
  async function attempt(quizId, title, choice, { verify, hint, repeat } = {}) {
    const question = { type: 'single', prompt: 'PRIVATE ' + quizId, options: ['PRIVATE A', 'PRIVATE B'],
      correct: [0], explanation: 'PRIVATE explanation', familyId: quizId, knowledgeId: 'gd.convergence',
      hints: ['PRIVATE hint'], ...(verify ? { verificationTargets: ['private-tag'] } :
        { optionMisconceptions: [null, 'private-tag'] }) }
    if (quizId === 'step') Object.assign(question, {
      prompt: '步长过大会怎样？', options: ['可能在极小值两侧振荡', '一定更快收敛'],
    })
    let { revision } = await run('quiz_save', { courseId, quizId, title, questions: [question] })
    if (hint) revision = (await run('quiz_hint', { quizId, revision, index: 0 })).revision
    const submit = async retry => {
      clock += 120000
      return run('quiz_submit', { quizId, revision, answers: [[choice]], assisted: false, retry })
    }
    revision = (await submit(false)).revision
    if (repeat) await submit(true)
  }
  await attempt('step', '步长与收敛', 1, { repeat: true })
  await attempt('overshoot', '振荡与发散', 1)
  await attempt('hint', '边界条件', 0, { hint: true, verify: true })
  await attempt('check', '边界条件', 0, { verify: true })
  const grades = await run('outcomes', { courseId })
  const style = await run('learning_style', {})
  server = await startWorkspace(run, { env: {} })
  browser = await chromium.launch({ channel, headless: true })
  const page = await browser.newPage({ viewport: { width: 1320, height: 820 } })
  const errors = [], calls = [], opened = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', req => {
    if (req.url().endsWith('/api/teaching_insights')) calls.push(req.postDataJSON())
    if (req.url().endsWith('/api/quiz_open')) opened.push(req.postDataJSON())
  })
  page.setDefaultTimeout(12000)
  await page.goto(server.url)
  await page.click('nav [data-page=outcomes]')
  await page.waitForSelector('.outcome-grid')
  assert.deepEqual(calls, [])
  const filter = '[data-outcome-course]'
  const rate = id => '[data-item-quiz=' + id + '] [data-item-rate]'
  await page.selectOption(filter, 'empty')
  await page.waitForSelector('.insight-quality:has-text("交卷后")')
  await page.selectOption(filter, courseId)
  await page.waitForSelector(rate('step'))
  assert.deepEqual(calls, [{ courseId: 'empty' }, { courseId }])
  assert.equal(await page.locator('.insight-item').count(), 4)
  assert.equal(await page.locator('.insight-timeline article').count(), 5)
  const summary = await page.innerText('.teaching-insights')
  assert.doesNotMatch(summary, /PRIVATE|private-tag/)
  for (const label of ['步长与收敛', '重复命中同一误选标签', '跨题族命中同一标签', '忽略诊断时', '辅助 1', '已有改善迹象']) {
    assert.ok(summary.includes(label), label)
  }
  assert.match(await page.innerText('[data-item-quiz=hint]'), /hint/)
  assert.match(await page.innerText('[data-item-quiz=check]'), /check/)
  await page.locator('.insight-timeline summary').first().click()
  await page.waitForSelector('.insight-timeline details[open] small:has-text("反证 1")')
  await page.selectOption(rate('step'), 'clear')
  await page.waitForSelector('.insight-status:has-text("已保存")')
  assert.match(await page.innerText('[data-item-quiz=step]'), /重复命中/)
  await page.selectOption(rate('check'), 'ambiguous')
  await page.waitForSelector('.insight-quality h2:has-text("3 / 4")')
  assert.deepEqual(opened, [])
  const preview = id => '[data-item-quiz=' + id + '] .insight-preview'
  await page.click(preview('step') + ' summary')
  await page.waitForSelector(preview('step') + ':has-text("步长过大会怎样")')
  assert.deepEqual(opened, [{ quizId: 'step' }])
  assert.deepEqual(await page.locator(preview('step') + ' li').allTextContents(),
    ['可能在极小值两侧振荡', '一定更快收敛'])
  assert.doesNotMatch(await page.innerText('.teaching-insights'), /PRIVATE|private-tag/)
  if (process.env.TEACHER_GUIDE) {
    mkdirSync(process.env.TEACHER_GUIDE, { recursive: true })
    await page.screenshot({ path: join(process.env.TEACHER_GUIDE, 'insights.png'), animations: 'disabled' })
  }
  const url = '**/api/quiz_open'
  for (const field of ['courseId', 'quizId', 'index']) {
    await page.route(url, async route => {
      const response = await route.fetch()
      const deck = await response.json()
      if (field === 'index') deck.questions[0].index++
      else deck[field] = 'other'
      await route.fulfill({ response, json: deck })
    }, { times: 1 })
    await page.click(preview('hint') + ' summary')
    await page.waitForSelector(preview('hint') + ':has-text("无法核对")')
    assert.doesNotMatch(await page.innerText(preview('hint')), /PRIVATE/)
    await page.click(preview('hint') + ' summary')
  }
  await page.click(preview('hint') + ' summary')
  await page.waitForSelector(preview('hint') + ' li')
  assert.doesNotMatch(await page.innerText(preview('hint')), /PRIVATE explanation|private-tag/)
  await page.click('[data-outcome-refresh]')
  await page.waitForSelector(rate('check'))
  assert.equal(await page.inputValue(rate('check')), 'ambiguous')
  await page.selectOption(rate('check'), '')
  await page.waitForSelector('.insight-status:has-text("已清除")')
  const { ratingRevision, quality } = await run('teaching_insights', { courseId })
  assert.equal(quality.flaggedCount, 2)
  assert.equal(quality.rows.find(row => row.quizId === 'check').rating, null)
  await run('item_rate', { courseId, sessionId, revision: ratingRevision, quizId: 'hint', number: 1, rating: 'key' })
  await page.selectOption(rate('hint'), 'unclear')
  await page.waitForSelector('.insight-status:has-text("请刷新")')
  assert.ok(await page.isDisabled(rate('step')))
  await page.click('[data-outcome-refresh]')
  await page.waitForSelector(rate('hint'))
  assert.equal(await page.inputValue(rate('hint')), 'key')
  assert.deepEqual(await run('outcomes', { courseId }), grades)
  assert.deepEqual(await run('learning_style', {}), style)
  await page.setViewportSize({ width: 360, height: 740 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  await page.selectOption(filter, '')
  await page.waitForSelector('.outcome-grid')
  assert.equal(await page.locator('.insight-quality').count(), 0)
  assert.deepEqual(errors, [])
  console.log('Passed course-specific item quality, ratings, conflict recovery and simulated policy replay')
} finally {
  await browser?.close()
  server?.close()
  rmSync(root, { recursive: true, force: true })
}
