import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { startWorkspace } from '../src/web.js'

const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-routes-'))
const run = createTeacher(createDesktopStore(root))
const channel = process.env.TEACHER_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
let browser, server
try {
  const courseId = 'attention'
  const { sessionId } = await run('start', { courseId, goal: '理解缩放点积注意力' })
  const owner = { courseId, sessionId }
  const settings = await run('learning_style', {})
  await run('learning_style_save', { ...settings, style: { ...settings.style, auto: false } })
  async function pin(title, kind, content) {
    const { item } = await run('library_save', { title, kind, content })
    const ref = { id: item.id, digest: item.versions[0].digest }
    await run('library_link', { ...owner, ...ref, linked: true })
    return ref
  }
  const lecture = await pin('讲义 · 向量与点积', 'book', '# 向量\n点积是对应分量乘积的和。')
  await pin('论文 · 注意力机制', 'paper', '缩放点积注意力\n将分数除以键维度的平方根。')
  await pin('仓库 · attention.py', 'code', 'scores = q @ k.T\nweights = softmax(scores / sqrt(d))')
  await pin('扩展阅读 · 卷积网络', 'text', 'PRIVATE')
  const prompts = [], lessons = [], errors = []
  server = await startWorkspace(run, { env: {},
    async generateRoute(prompt) {
      prompts.push(prompt)
      const { materials } = JSON.parse(prompt.split('\nDATA ').at(-1))
      const cite = kind => ({ source: materials.find(m => m.kind === kind).source, startLine: 2, endLine: 2 })
      return { units: [
        { id: 'u1', title: '从点积到相关性', objective: '给定两组向量，比较它们的点积。',
          prerequisites: [], check: '换一组向量，独立算出点积并解释正负号。', sources: [cite('book')] },
        { id: 'u2', title: '解释缩放因子', objective: '将公式中的键维度与实现中的变量对应起来。',
          prerequisites: ['u1'], check: '把维度从 16 改为 64，预测缩放因子的变化并核对代码。',
          sources: [cite('paper'), cite('code')] },
      ] }
    },
    async generateLearning(prompt) {
      lessons.push(prompt)
      return { lesson: '先看两组向量，点积如何计算？', source: '', questions: [] }
    },
  })
  browser = await chromium.launch({ channel, headless: true })
  const page = await browser.newPage({ viewport: { width: 1320, height: 820 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  async function visit() {
    await page.goto(server.url)
    await page.click('nav [data-page=collection]')
    await page.selectOption('#lib-filter', courseId)
    await page.click('#lib-route summary')
  }
  await visit()
  await page.waitForSelector('#route-start:disabled')
  for (const title of ['讲义', '论文', '仓库']) await page.check('.lib-entry:has-text("' + title + '") input')
  assert.equal(prompts.length, 0)
  assert.match(await page.innerText('#route-generate'), /可能消耗额度/)
  await page.click('#route-start')
  const first = '[data-unit=u1]', second = '[data-unit=u2]'
  await page.waitForSelector(second)
  assert.equal(prompts.length, 1)
  assert.doesNotMatch(prompts[0], /PRIVATE|卷积网络/)
  assert.match(await page.innerText(second), /先修 · 从点积到相关性/)
  assert.match(await page.innerText(second), /独立验证/)
  assert.equal(await page.locator(second + ' .route-cite').count(), 2)
  await page.click(second + ' .route-cite:has-text("仓库")')
  await page.waitForSelector('#lib-reader mark:has-text("weights")')
  await page.click('#lib-location button:has-text("返回学习路线")')
  if (process.env.TEACHER_GUIDE) {
    mkdirSync(process.env.TEACHER_GUIDE, { recursive: true })
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: join(process.env.TEACHER_GUIDE, 'route.png'), animations: 'disabled' })
  }
  await page.setViewportSize({ width: 360, height: 740 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  await page.setViewportSize({ width: 1320, height: 820 })
  await page.click(second + ' [data-edit-unit]')
  assert.ok(await page.isDisabled(second + ' button:has-text("上移")'))
  const edit = '用代码验证维度变化'
  await page.fill(second + ' input[name=title]', edit)
  assert.ok(await page.isDisabled(first + ' [data-study-unit]'))
  await page.click('#lib-refresh')
  await page.waitForSelector('#route-save:enabled')
  assert.ok((await page.innerText(second)).includes(edit))
  await page.click('#route-save')
  await page.waitForSelector('#route-status:has-text("已保存学习路线")')
  await run('library_save', { id: lecture.id, baseDigest: lecture.digest,
    title: '讲义 · 向量与点积', kind: 'book', content: '# 新版\n点积定义已更新。' })
  await page.reload()
  await visit()
  await page.waitForSelector(first + '[data-affected]')
  assert.equal(await page.locator('[data-affected]').count(), 1)
  assert.match(await page.innerText(first), /有新版/)
  assert.ok((await page.innerText(second)).includes(edit))
  assert.ok(await page.isHidden('#route-start'))
  assert.equal(prompts.length, 1)
  await page.click(first + ' [data-compare-edition]')
  await page.waitForSelector('#lib-compare[open] [data-ref-status=changed]')
  assert.match(await page.innerText('#lib-compare-refs'), /从点积到相关性/)
  assert.doesNotMatch(await page.innerText('#lib-compare-refs'), /用代码验证/)
  assert.equal(await page.inputValue('#lib-version'), lecture.digest)
  assert.equal(await page.inputValue('#lib-compare-from'), lecture.digest)
  assert.match(await page.innerText('#lib-compare-changes'), /点积定义已更新/)
  await page.click('#lib-location button:has-text("返回学习路线")')
  await run('library_link', { ...owner, ...lecture, linked: false })
  await page.click('#lib-refresh')
  await page.waitForSelector('#collection .lib:enabled')
  await page.waitForSelector(first + ' .route-cite:disabled')
  assert.ok(await page.isDisabled(first + ' [data-study-unit]'))
  assert.ok(await page.isEnabled(second + ' [data-study-unit]'))
  await page.click(second + ' [data-study-unit]')
  assert.equal(lessons.length, 0)
  await page.click(second + ' [data-launch-submit]')
  await page.waitForSelector(second + ' [data-launch-open=lesson]')
  assert.equal(lessons.length, 1)
  assert.doesNotMatch(lessons[0], /PRIVATE/)
  await page.click(second + ' [data-launch-open=lesson]')
  await page.waitForSelector('#lesson .flow-sources button:enabled')
  assert.equal(await page.locator('#lesson .flow-sources button:enabled').count(), 2)
  await page.click('nav [data-page=home]')
  await page.click('#learning-home [data-launch-open=route]')
  await page.waitForSelector(second)
  assert.equal(await page.inputValue('#lib-filter'), courseId)
  assert.ok((await page.innerText(second)).includes(edit))
  assert.equal(prompts.length, 1)
  assert.deepEqual(errors, [])
  console.log('Passed route generation, evidence, prerequisite order, edits, version changes and unit study')
} finally {
  await browser?.close()
  server?.close()
  rmSync(root, { recursive: true, force: true })
}
