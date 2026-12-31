import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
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
  const { url } = await call('workspace')
  local = await startWorkspace(localTeacher(), { env: {} })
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
  await call('checkpoint', { ...base, point: '进程状态', lesson: '磁盘就绪后呢？' })
  await page.waitForSelector('#lesson [data-launch-lesson]:has-text("磁盘就绪")')
  const plan = await call('learning_plan', { courseId })
  await call('checkpoint', { ...base, point: '调度', lesson: 'FCFS 周转时间',
    turn: { checkpointRevision: plan.guide.checkpointRevision, feedback: 'advance' } })
  await page.waitForSelector('#lesson [data-launch-lesson]:has-text("FCFS")')
  assert.match(await page.innerText('#lesson .flow-activity'), /对话反馈 1 轮/)
  assert.equal((await call('open', { courseId })).revision, next.revision)
  assert.deepEqual(errors, [])
  console.log('Passed host-driven progress via stdio MCP and read-only lesson UI')
} finally {
  await browser?.close()
  local?.close()
  await client.close()
  rmSync(root, { recursive: true, force: true })
}
