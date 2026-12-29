import { chromium } from 'playwright-core'
import { startWorkspace } from '../src/web.js'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

// Never use the caller's storage or persistent browser profile.
const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-browser-'))
const run = createTeacher(createDesktopStore(root))
const server = await startWorkspace(run)
const channel = process.env.TEACHER_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
let browser
try {
  browser = await chromium.launch({ channel, headless: true })
  const page = await browser.newPage({ viewport: { width: 1320, height: 850 } })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => {
    if (msg.type() === 'error' && !msg.text().includes('404')) errors.push(msg.text().slice(0, 100))
  })
  await page.goto(server.url)
  await page.waitForSelector('#courses .empty')
  for (const [courseId, goal, actions] of [
    ['os-memory', 'TLB 未命中一定会导致缺页吗？', ['explain', 'verify', 'pause']],
    ['attention', '问题'.repeat(120), ['explain', 'summarize', 'finish']],
    ['csapp', '缓存的局部性如何影响程序性能？', ['explain', 'example']],
  ]) {
    let session = await run('start', { courseId, goal })
    for (const action of actions) {
      const { sessionId, revision } = session
      session = await run('step', { courseId, sessionId, revision, action })
    }
  }
  await page.click('#refresh')
  await page.waitForSelector('.course-link')
  await page.fill('#query', 'os-memory')
  assert.equal(await page.locator('.course-link').count(), 1)
  assert.equal(await page.locator('.visited').count(), 3)
  await page.fill('#query', '')
  await page.click('[data-filter=completed]')
  assert.equal(await page.locator('.course-link').count(), 1)
  await page.click('[data-filter=all]')
  await page.focus('#resize')
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('#sidebar').evaluate(el => el.offsetWidth), 224)
  await page.keyboard.press('ArrowLeft')
  await page.click('#begin')
  await page.waitForSelector('.lesson-actions')
  assert.equal(await page.locator('.lesson-card:focus').count(), 1)

  async function navigate(tab) {
    // matchMedia changes settle on the rendering cycle after viewport resize.
    await page.waitForFunction(() => document.querySelector('#sidebar').inert === matchMedia('(max-width: 930px)').matches)
    if (page.viewportSize().width <= 930) await page.click('#menu')
    await page.click('.rail [data-page=' + tab + ']')
    await page.waitForSelector('#' + tab)
  }
  for (const width of [1320, 960, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    if (width === 768) await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const tab of ['home', 'map', 'quiz', 'lab']) {
      await navigate(tab)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, tab + ' at ' + width)
      if (width === 1320 && tab === 'map') {
        await page.waitForFunction(() => {
          const field = document.querySelector('.tg-field')
          return field && field.scrollWidth <= field.clientWidth + 1
        })
      }
    }
  }
  await page.click('#menu')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#menu:focus').count(), 1)
  await page.fill('[name=guess]', '4')
  await page.click('#lab [type=submit]')
  assert.equal((await page.textContent('[data-value]')).trim(), '4')
  await page.selectOption('#lab select', { label: '进程调度' })
  await page.fill('[name=guess]', '运行')
  await page.click('#lab [type=submit]')
  await page.click('#lab [type=submit]')
  assert.equal(await page.locator('.trail li').count(), 3)
  await page.click('[data-back]')
  assert.equal(await page.locator('.trail li').count(), 2)
  await page.setViewportSize({ width: 1320, height: 850 })
  await navigate('map')
  await page.click('.toggle-info')
  await page.waitForSelector('#node-detail', { state: 'hidden' })
  await page.waitForFunction(() => document.querySelector('.tg-field').clientWidth > 800)
  await page.click('.toggle-info')
  await page.click('#outline-open')
  assert.equal(await page.locator('#outline nav button').count(), 7)
  assert.equal(await page.locator('#outline-sections section').count(), 9)
  await page.click('#outline [data-course=rl]')
  await page.focus('#outline [data-topic="rl.dqn"]')
  await page.keyboard.press('Enter')
  const groupCount = name => page.locator('[data-group=' + name + '] button').count()
  const chooseStart = id => page.selectOption('.tg-route select', id)
  await chooseStart('rl.q-learning')
  assert.equal(await groupCount('order'), 19)
  assert.equal(await groupCount('additional'), 13)
  assert.equal(await groupCount('foundation'), 4)
  assert.equal(await groupCount('path'), 2)
  await chooseStart('os.tlb')
  await page.waitForSelector('.tg-warning')
  assert.equal(await groupCount('order'), 19)
  await page.click('#outline-open')
  await page.click('#outline [data-course=os]')
  await page.click('#outline [data-topic="os.tlb"]')
  assert.equal(await page.inputValue('.tg-route select'), '')
  await chooseStart('csapp.cache')
  assert.equal(await groupCount('additional'), 5)
  assert.equal(await groupCount('order'), 8)
  assert.match(await page.textContent('.tg-source'), /DSH/)
  if (process.env.TEACHER_PREVIEW) await page.screenshot({ path: join(process.env.TEACHER_PREVIEW, 'teacher-map.png'), fullPage: true })
  await page.click('.tg-modes [data-mode=all]')
  assert.equal(await page.locator('.tg-field g[data-id]').count(), 90)
  await page.click('.tg-modes [data-mode=local]')
  assert.equal(await page.locator('.tg-field g[data-id]').count(), 5)
  await page.setViewportSize({ width: 320, height: 740 })
  await page.click('#outline-open')
  assert.equal(await page.locator('#outline').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  await page.setViewportSize({ width: 1320, height: 850 })
  assert.deepEqual(await run('graph_get', {}), { revision: 0, nodes: [] })
  await page.fill('.tg-tools input', 'os.tlb')
  await page.keyboard.press('Enter')
  await page.click('.tg-summary button')
  assert.equal(await page.inputValue('[name=topics]'), '')
  assert.match(await page.textContent('#topic-warning'), /os\.tlb/)
  await page.fill('[name=topics]', 'os.tlb')
  await page.fill('[name=courseId]', 'smoke')
  await page.click('#course-form .cta')
  await page.click('[data-signal=experiment]')
  await page.waitForSelector('.coach-handoff')
  const ctx = await run('context', { courseId: 'smoke' })
  assert.equal(ctx.request, 'experiment')
  const saved = await run('experiment_save', { courseId: 'smoke', spec: {
    title: '缓存访问', unit: '', kind: 'state', question: '下一次是否命中？', transfer: '换一种访问顺序呢？',
    frames: [{ label: '访问 A', value: '未命中', note: '缓存为空。' },
      { label: '再次访问 A', value: '命中', note: 'A 已缓存。' }],
  } })
  const { sessionId, revision, evidence } = await run('context', { courseId: 'smoke' })
  await run('teach', { courseId: 'smoke', sessionId, revision, evidence,
    message: '请先观察第一次填充。', question: '同一页再次访问会怎样？' })
  await page.waitForSelector('.coach-note:has-text("第一次填充")')
  await page.click('[data-action=respond]')
  await page.waitForSelector('blockquote:has-text("同一页再次访问")')
  await page.click('.coach button:has-text("实验室")')
  await page.waitForSelector('#lab h2:has-text("缓存访问")')
  await page.fill('[name=guess]', '命中')
  await page.click('#lab [type=submit]')
  await page.click('#lab [data-observe]')
  await page.waitForSelector('[data-observation]:has-text("已回传")')
  const seen = await run('experiment_open', { experimentId: saved.experimentId })
  assert.deepEqual(seen.observation, { observed: 2, predicted: 1, complete: true })
  await page.click('#lab [data-learn]')
  await run('quiz_save', { courseId: 'smoke', quizId: 'quiz-1', title: '迁移练习', questions: [
    { type: 'single', knowledgeId: 'os.tlb', prompt: '首次访问空缓存命中吗？',
      options: ['是', '否'], correct: [1], explanation: '尚无条目。' },
    { type: 'multiple', knowledgeId: 'os.tlb', prompt: '选择两种可能的结果。',
      options: ['命中', '未命中', '必然缺页'], correct: [0, 1], explanation: '检查映射。' },
  ] })
  await page.click('.coach button:has-text("Quiz")')
  await page.click('.qz button:has-text("开始练习")')
  await page.check('.qz input[type=radio] >> nth=0')
  await page.check('.qz input[type=checkbox] >> nth=0')
  await page.selectOption('.qz [name=assistance]', 'alone')
  await page.check('.qz input[type=checkbox] >> nth=1')
  await page.click('.qz [type=submit]')
  await page.waitForSelector('.qz-score:has-text("独立")')
  await page.waitForSelector('.qz-score')
  assert.deepEqual((await run('context', { courseId: 'smoke' })).quiz.weakTopics, ['os.tlb'])
  await page.click('.qz button:has-text("重练错题")')
  await page.check('.qz input[type=radio] >> nth=1')
  await page.click('.qz [type=submit]')
  await page.click('.qz button:has-text("返回课程")')
  await page.waitForSelector('.coach-stats:has-text("错题重练")')
  assert.equal((await run('context', { courseId: 'smoke' })).quiz.next, 'transfer')
  await page.waitForSelector('#lesson blockquote')
  assert.equal((await run('open', { courseId: 'smoke' })).revision, 2)
  await page.reload()
  await page.click('.course-link:has-text("smoke")')
  await page.waitForSelector('#lesson blockquote')
  await navigate('map')
  await page.click('#edit')
  await page.fill('#graph-id', 'os.page')
  await page.fill('#graph-label', '页表')
  await page.click('#graph-apply')
  await page.click('#graph-form .cta')
  await page.waitForSelector('#editor', { state: 'hidden' })
  await page.reload()
  await navigate('map')
  await page.waitForSelector('#source:has-text("版本 1")')
  await page.click('#outline-open')
  await page.click('#outline [data-course=os]')
  await page.click('#outline [data-topic="os.tlb"]')
  assert.equal(await page.isVisible('#edit'), false)
  await page.click('#graph-personal')
  assert.equal(await page.locator('.tg-field g[data-id]').count(), 1)
  assert.equal(await page.isVisible('#edit'), true)
  assert.equal((await run('graph_get', {})).nodes[0].id, 'os.page')
  assert.deepEqual(errors, [])
  console.log('Passed navigation, responsive layouts, keyboard, graph persistence, lesson sync, experiments, quiz retries and restart')
} finally {
  server.close()
  await browser?.close()
  rmSync(root, { recursive: true, force: true })
}
