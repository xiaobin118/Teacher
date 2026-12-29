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
    for (const tab of ['home', 'map', 'lab']) {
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
  await page.click('.toggle-info')
  await page.fill('.tg-tools input', 'os.tlb')
  await page.keyboard.press('Enter')
  await page.click('.tg-summary button')
  assert.equal(await page.inputValue('[name=topics]'), 'os.tlb')
  await page.fill('[name=courseId]', 'smoke')
  await page.click('#course-form .cta')
  await page.click('.lesson-actions .cta')
  await page.waitForSelector('#lesson blockquote')
  assert.equal((await run('open', { courseId: 'smoke' })).revision, 2)
  await page.reload()
  await page.click('.course-link:has-text("smoke")')
  await page.waitForSelector('#lesson blockquote')
  assert.deepEqual(errors, [])
  console.log('Passed course navigation, responsive layout, keyboard, graph, experiments and restart')
} finally {
  server.close()
  await browser?.close()
  rmSync(root, { recursive: true, force: true })
}
