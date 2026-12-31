import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { startWorkspace } from '../src/web.js'

const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-continuity-'))
const run = createTeacher(createDesktopStore(root))
const channel = process.env.TEACHER_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
let browser, server
try {
  const courseId = 'memory', quizId = 'address'
  const { sessionId, revision } = await run('start', { courseId, goal: '理解虚拟地址转换' })
  const owner = { courseId, sessionId }
  await run('quiz_save', { courseId, quizId, title: '地址转换练习', questions: [{
    type: 'single', prompt: '快表保存了什么？', knowledgeId: 'os.tlb', familyId: 'cache',
    options: ['最近使用的地址映射', '所有物理页的内容'], correct: [0],
    explanation: '快表缓存虚拟页到物理页框的映射。',
  }] })
  const errors = [], generations = []
  server = await startWorkspace(run, { env: {}, generateLearning: async () => assert.fail('No generation on resume') })
  browser = await chromium.launch({ channel, headless: true })
  const page = await browser.newPage({ viewport: { width: 1320, height: 820 } })
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', req => {
    if (req.url().endsWith('/api/learning_generate')) generations.push(req.postDataJSON())
  })
  page.setDefaultTimeout(12000)
  await page.goto(server.url)
  await page.waitForSelector('#learning-home [data-flow-stage=practice]')
  assert.ok(await page.isHidden('#learning-home [data-launch-resume]'))
  assert.ok(await page.isHidden('#learning-home [data-launch-lesson]'))
  await page.click('#learning-home [data-launch-open=lesson]')
  await page.waitForSelector('#lesson [data-flow-stage=practice]')
  await page.click('#lesson [data-launch-submit]')
  await page.waitForSelector('#lesson [data-launch-status]:has-text("请先输入学习目标")')
  await page.click('#lesson [data-launch-open=quiz]')
  await page.waitForSelector('.qz form:has-text("快表保存了什么")')

  const title = '操作系统 · 地址转换'
  const lines = ['📖 虚拟内存', '页表记录虚拟页与物理页框的对应关系。', '快表缓存常用映射。', '后续内容']
  const { item } = await run('library_save', { title, content: lines.join('\r\n') })
  const ref = { id: item.id, digest: item.versions[0].digest }
  await run('library_link', { ...owner, ...ref, linked: true })
  await run('library_save', { title, id: item.id, baseDigest: ref.digest, content: '新版正文' })
  const questions = ['快表未命中时，下一步查什么？', '换一次进程，缓存的映射还能直接用吗？']
  await run('learning_checkpoint', { ...owner, revision, quizId, questions,
    sources: [{ ...ref, startLine: 2, endLine: 3 }],
    lesson: '# 地址转换\n\n## 地址拆分\n\n每页大小为 $2^{12}$ 字节。\n\n    [页号][页内偏移]\n\n## 访问流程\n\n处理器按页号找到映射，再保留页内偏移。现在试着解释快表为什么能让这一步更快。' })
  await page.reload()
  await page.waitForSelector('#learning-home .flow-sources button:enabled')
  const lesson = page.locator('#learning-home [data-launch-lesson].doc-reader')
  assert.equal(await lesson.locator('h2').count(), 2)
  assert.equal(await lesson.locator('[role=math]').getAttribute('aria-label'), '2^{12}')
  assert.equal(await lesson.locator('pre').textContent(), '[页号][页内偏移]')
  assert.deepEqual(await page.locator('#learning-home .flow-questions li').allTextContents(), questions)
  assert.match(await page.innerText('#learning-home .flow-sources'), /第 2–3 行/)
  if (process.env.TEACHER_GUIDE) {
    mkdirSync(process.env.TEACHER_GUIDE, { recursive: true })
    await page.waitForSelector('.course-link')
    await page.screenshot({ path: join(process.env.TEACHER_GUIDE, 'continuity.png'), animations: 'disabled' })
  }
  await page.click('#learning-home .flow-sources button')
  await page.waitForSelector('#lib-reader mark')
  assert.equal(await page.inputValue('#lib-version'), ref.digest)
  assert.equal(await page.textContent('#lib-reader mark'), lines.slice(1, 3).join('\r\n'))
  await page.click('nav [data-page=home]')
  await page.click('#learning-home [data-launch-open=lesson]')
  await page.waitForSelector('#lesson .flow-sources button:enabled')
  await page.click('#lesson [data-launch-open=quiz]')
  await page.check('.qz input[type=radio] >> nth=1')
  await page.selectOption('.qz [name=assistance]', 'alone')
  await page.click('.qz [type=submit]')
  await page.waitForSelector('.qz-score .flow-sources button:enabled')
  assert.deepEqual(await page.locator('.qz-score .flow-questions li').allTextContents(), questions)
  await run('library_link', { ...owner, ...ref, linked: false })
  await page.reload()
  await page.waitForSelector('#learning-home .flow-sources button:disabled')
  assert.match(await page.innerText('#learning-home .flow-sources'), /已失效/)
  assert.ok(await page.isHidden('#learning-home [data-launch-open=quiz]'))
  assert.deepEqual(await page.locator('#learning-home .flow-questions li').allTextContents(), questions)
  await page.setViewportSize({ width: 360, height: 740 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  await run('quiz_save', { courseId, quizId: 'recheck', title: '迁移练习', questions: [{
    type: 'single', prompt: '换一个进程会怎样？', knowledgeId: 'os.tlb', familyId: 'swap',
    options: ['核对进程标识', '忽略进程标识'], correct: [0], explanation: '检查标签。',
  }] })
  await page.reload()
  await page.waitForSelector('#learning-home .flow-title :text("上次独立作答有误")')
  const activity = await run('start', { courseId: 'activity', goal: '观察内存访问' })
  const preference = await run('learning_style', {})
  await run('learning_style_save', { ...preference, style: { ...preference.style, interactive: 'always' } })
  await run('workspace_ui', { courseId: 'activity', sessionId: activity.sessionId, revision: 0,
    title: '地址映射', source: 'function render(){return {state:{},blocks:[{type:"text",text:"地址映射观察"}]}}' })
  await page.reload()
  await page.waitForSelector('#learning-home [data-flow-stage=interactive]')
  assert.ok(await page.isHidden('#learning-home [data-launch-resume]'))
  assert.ok(await page.isHidden('#learning-home [data-launch-lesson]'))
  await page.click('#learning-home [data-launch-open=interactive]')
  await page.waitForSelector('.studio-stage :text("地址映射观察")')
  await page.setViewportSize({ width: 1320, height: 820 })
  await page.click('nav [data-page=home]')
  await page.click('#learning-home [data-launch-open=lesson]')
  await page.fill('#lesson [data-launch-goal]', '最小二乘')
  await page.click('#lesson [data-find-exam]')
  await page.waitForSelector('#lib-research a[href$="#page=2"]')
  assert.equal(await page.inputValue('#research-topics'), '最小二乘')
  assert.equal(await page.inputValue('#research-rows input'), '')
  assert.deepEqual(generations, [])
  assert.deepEqual(errors, [])
  console.log('Passed activity-only resume, pinned source lines, open questions and stale references without generation')
} finally {
  await browser?.close()
  server?.close()
  rmSync(root, { recursive: true, force: true })
}
