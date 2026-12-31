import { lesson as examCase, worksheet as examSheet, reviewWorksheet } from './exam-case.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { chromium } from 'playwright-core'
import { startWorkspace } from '../src/web.js'
import { localTeacher } from '../src/local.js'

// A deterministic host fixture uses the actual stdio server, HTTP listener and UI.
// No model calls, API credentials, existing lesson data or external network needed.
const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-bridge-ui-'))
process.env.TEACHER_DATA_DIR = root
const channel = process.env.TEACHER_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
const client = new Client({ name: 'codex_cli_rs', version: 'fixture' })
let browser, local
async function call(name, args = {}) {
  const reply = await client.callTool({ name: 'teacher_' + name, arguments: args })
  assert.ok(!reply.isError, 'Unexpected bridge error in ' + name)
  return JSON.parse(reply.content[0].text)
}

try {
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [resolve('bin/mcp.js')], env: { TEACHER_DATA_DIR: root },
  }))
  const { url } = await call('home')
  local = await startWorkspace(localTeacher(), { env: {}, reviewWorksheet })
  browser = await chromium.launch({ channel })
  const page = await browser.newPage({ viewport: { width: 1320, height: 850 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(18000)
  const errors = []
  const origins = [url, local.url].map(link => new URL(link).origin)
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url())
    if (origins.includes(origin) && !pathname.includes('reader_chat')) return route.continue()
    errors.push('Unexpected request')
    return route.abort()
  })
  for (const address of [local.url, url]) {
    await page.goto(address)
    await page.waitForSelector('#welcome')
    assert.equal(await page.locator('#agent-bridge, #bridge-question').count(), 0)
  }
  const courseId = 'host'
  const lesson = await call('start', { courseId, goal: 'Host lesson', language: 'zh' })
  // This tab stays visible alongside Codex. No focus change or manual refresh.
  await page.click('.course-link')
  await page.waitForSelector('.host-progress')
  assert.equal(await page.locator('.lesson-actions, [data-action=respond]').count(), 0)
  const { revision, sessionId } = lesson
  const next = await call('step', { courseId, sessionId, revision, action: 'explain', language: 'zh' })
  await page.waitForSelector('.host-progress:has-text("讲解")')
  assert.equal((await call('open', { courseId, language: 'zh' })).revision, next.revision)
  const base = { courseId, sessionId, revision: next.revision }
  await call('graph_save', { revision: 0, nodes: [{ id: 'os.event', label: '事件顺序' }] })
  const worksheet = [
    { skill: '事件顺序', prompt: '画出两个进程的时间线。' },
    { skill: '抢占条件', prompt: '换成非抢占策略，哪些时刻会不同？' },
    { skill: '等待时间', prompt: '分别求两种策略下的平均等待时间。' },
  ]
  await call('checkpoint', { ...base, point: '进程状态', lesson: '单核 CPU 上，A 在 0 ms 到达，需要运行 6 ms。B 在 2 ms 到达，需要运行 2 ms。采用最短剩余时间优先策略，忽略切换开销。', worksheet })
  await page.waitForSelector('#lesson [data-launch-lesson]:has-text("单核 CPU")')
  const form = page.locator('#lesson .worksheet')
  const fields = form.locator('label textarea')
  assert.equal(await fields.count(), 3)
  await fields.first().fill('一次推演')
  await fields.nth(1).fill('只改变后段')
  // Exercise the copy action without touching the desktop clipboard.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copiedSheet = text }
  })
  await form.getByText('复制整组作答').click()
  await form.getByText(/已复制/).waitFor()
  const copied = await page.evaluate(() => window.copiedSheet)
  assert.match(copied, /Q1.*时间线。\n我的作答\u3000一次推演/)
  assert.match(copied, /Q3.*等待时间。\n我的作答\u3000（未作答）/)
  const plan = await call('learning_plan', { courseId })
  assert.doesNotMatch(JSON.stringify(plan), /一次推演/)
  assert.deepEqual(plan.workflow.worksheet, worksheet)
  await call('checkpoint', { ...base, point: '调度', lesson: 'FCFS 周转时间 · 先按到达顺序排队，再比较两种策略下各进程的完成时刻。',
    turn: { checkpointRevision: plan.guide.checkpointRevision, feedback: 'advance', review: ['independent', 'partial', 'skipped'] } })
  await page.waitForSelector('#lesson [data-launch-lesson]:has-text("FCFS")')
  assert.equal(await form.count(), 0)
  const feedback = await page.innerText('#lesson .sheet-review')
  assert.match(feedback, /待变式复测\u3000抢占条件/)
  assert.match(feedback, /事件顺序 · 独立完成/)
  assert.match(feedback, /等待时间 · 未作答/)
  assert.match(await page.innerText('#lesson .flow-activity'), /对话反馈 1 轮/)
  assert.equal((await call('open', { courseId })).revision, next.revision)
  await page.click('#lesson [data-launch-open=map]')
  await page.waitForSelector('#map:visible')
  // Submit from the local UI against the same on-disk course. Substitute only
  // the model call. The real MCP connection should see the resulting labels.
  const fs = await call('start', { courseId: 'fs', goal: '文件系统期末考试', language: 'zh' })
  await call('checkpoint', { courseId: 'fs', sessionId: fs.sessionId, revision: fs.revision,
    point: '混合索引', lesson: examCase, worksheet: examSheet })
  await page.goto(local.url)
  await page.click('.course-link:has-text("文件系统期末考试")')
  await fields.first().waitFor()
  assert.equal(await fields.count(), 9)
  async function capture(name) {
    if (!process.env.TEACHER_GUIDE) return
    mkdirSync(process.env.TEACHER_GUIDE, { recursive: true })
    await page.locator(name === 'exam-review' ? '#lesson .sheet-review' : '#lesson .learning-flow').screenshot({
      path: join(process.env.TEACHER_GUIDE, name + '.png'), animations: 'disabled',
    })
  }
  await capture('exam-sheet')
  await fields.first().fill('73、74，第一块 3 B，第二块 4096 B')
  await fields.nth(1).fill('都跳转五次。隐式需要读六块；常驻的 FAT 在内存查表，只读最后一块。')
  await fields.nth(2).fill('我还没学过二级索引')
  await form.getByText('用 Codex 讲评').click()
  await page.waitForSelector('#lesson .sheet-review details:has-text("还剩 3 B")')
  assert.equal(await fields.count(), 9)
  assert.match(await fields.first().inputValue(), /73、74/)
  await capture('exam-review')
  const reviewed = await call('learning_plan', { courseId: 'fs' })
  assert.deepEqual(reviewed.guide.teaching.diagnosis.retest, ['字节与块号'])
  assert.equal(reviewed.evidence.independent.total, 0)
  assert.doesNotMatch(JSON.stringify(reviewed), /73、74|还剩 3 B/)

  // Exercise both progress transports without issuing a download or a model job.
  const snapshot = (phase, installed, processed = 22) => ({
    courseId: 'fixture', installed, processed, total: 22, phase, units: 19, completed: 3,
  })
  let hostInstall = snapshot('installing', 5, 6)
  let browserInstall = snapshot('installing', 10, 12)
  let starts = 0
  await page.route('**/api/learning_sync', route => route.fulfill({ json: { revision: 0, installation: hostInstall } }))
  await page.route('**/api/learning_generate', route => {
    starts++
    return route.fulfill({ json: { id: 'fixture' } })
  })
  await page.route('**/api/learning_status', route => route.fulfill({ json: {
    status: browserInstall.phase === 'installing' ? 'running' : 'completed',
    installation: browserInstall, courseId: 'fs', lesson: '模拟安装',
  } }))
  await page.setViewportSize({ width: 360, height: 780 })
  await page.reload()
  const goal = page.locator('#learning-home [data-launch-goal]')
  const host = page.locator('.content > .course-installation')
  const submit = page.locator('#learning-home [data-launch-submit]')
  await goal.fill('比较 CS336 和另一门课程')
  assert.equal(await submit.innerText(), '使用 Codex 开始学习')
  await goal.fill('CS336')
  assert.equal(await submit.innerText(), '安装 CS336 资料')
  await host.getByRole('status').filter({ hasText: '已安装 5/22 份官方资料' }).waitFor()
  assert.match(await host.innerText(), /已学 3\/19 讲.*已检查 6\/22 份/)
  assert.equal(await host.getByRole('progressbar').getAttribute('value'), '5')
  hostInstall = snapshot('partial', 18)
  await host.getByText(/补齐 CS336 资料/).waitFor()
  assert.ok(await goal.evaluate(node => document.activeElement === node))
  assert.equal(await goal.inputValue(), 'CS336')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  hostInstall = snapshot('ready', 22)
  await host.getByText(/已安装 22\/22/).waitFor()
  await host.locator('summary').click()
  const launch = page.locator('#learning-home .course-installation')
  await submit.click()
  await launch.getByText(/已安装 10\/22/).waitFor()
  browserInstall = snapshot('offline', 10)
  await launch.getByText(/补齐 CS336 资料/).waitFor()
  assert.match(await launch.innerText(), /离线模式/)
  assert.ok(await submit.isEnabled())
  assert.equal(await submit.innerText(), '使用 Codex 开始学习')
  assert.equal(starts, 1)
  assert.ok(await host.getByRole('status').isHidden())
  assert.deepEqual(errors, [])
  console.log('Passed host-driven progress via stdio MCP, lesson UI and simulated installation progress')
} finally {
  await browser?.close()
  local?.close()
  await client.close()
  rmSync(root, { recursive: true, force: true })
}
