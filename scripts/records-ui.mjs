import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { startWorkspace } from '../src/web.js'

const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-records-'))
const run = createTeacher(createDesktopStore(root))
let server, browser
try {
  const courseId = 'systems'
  const { sessionId, revision } = await run('start', { courseId, goal: '操作系统中的分页机制' })
  const lesson = { courseId, sessionId, revision, lesson: 'PRIVATE lesson', point: '地址转换', covered: ['分页'] }
  await run('learning_checkpoint', lesson)
  await run('start', { courseId: 'math', goal: '高等数学' })
  server = await startWorkspace(run, { env: {} })
  const channel = process.env.TEACHER_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
  browser = await chromium.launch({ channel, headless: true })
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } })
  page.setDefaultTimeout(12000)
  const errors = [], clears = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (request.url().endsWith('/api/records_clear')) clears.push(request.postDataJSON())
  })
  await page.goto(server.url)
  await page.click('#manage-records')
  await page.waitForSelector('#records-course:enabled')
  assert.equal(await page.inputValue('#records-course'), '')
  assert.ok(await page.isDisabled('[data-records-clear]'))
  await page.selectOption('#records-course', courseId)
  await page.selectOption('#records-kind', 'checkpoint')
  await page.waitForSelector('[data-records-export]:enabled')
  const download = page.waitForEvent('download')
  await page.click('[data-records-export]')
  const file = await download
  assert.equal(file.suggestedFilename(), 'teacher-systems-checkpoint.json')
  const data = JSON.parse(readFileSync(await file.path(), 'utf8'))
  assert.equal(data.records[0].point, lesson.point)
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE|token|sessionId/)
  await page.click('[data-records-clear]')
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-records-cancel]', { state: 'hidden' })
  assert.equal(clears.length, 0)
  await page.click('[data-records-clear]')
  if (process.env.TEACHER_GUIDE) {
    mkdirSync(process.env.TEACHER_GUIDE, { recursive: true })
    await page.screenshot({ path: join(process.env.TEACHER_GUIDE, 'records.png'), animations: 'disabled' })
  }
  // Another process saves after preview. The first confirmation must not erase it.
  await run('learning_checkpoint', { ...lesson, point: '快表' })
  await page.click('[data-records-confirm]')
  await page.waitForSelector('[data-records-status]:has-text("已变化")')
  await page.waitForSelector('[data-records-clear]:enabled')
  assert.equal((await run('learning_plan', { courseId })).memory.current, '快表')
  await page.setViewportSize({ width: 360, height: 640 })
  await page.click('[data-records-clear]')
  assert.ok(await page.locator('#records').evaluate(node => node.scrollWidth <= node.clientWidth))
  await page.click('[data-records-confirm]')
  await page.waitForSelector('[data-records-status]:has-text("已清除")')
  await page.waitForSelector('#records-count:has-text("0")')
  assert.ok(await page.isDisabled('[data-records-clear]'))
  assert.equal(clears.length, 2)
  assert.ok(clears.every(row => row.confirmed && row.courseId === courseId && row.kind === 'checkpoint'))
  await page.click('[data-records-close]')
  await page.reload()
  await page.waitForSelector('#manage-records')
  assert.equal((await run('records_preview', { courseId, kind: 'checkpoint' })).count, 0)
  assert.equal((await run('dashboard', {})).length, 2)
  assert.deepEqual(errors, [])
  console.log('Passed local JSON download, cancellation, stale preview, mobile clear and reload')
} finally {
  await browser?.close()
  server?.close()
  rmSync(root, { recursive: true, force: true })
}
