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
  page.setDefaultTimeout(10000)
  const errors = []
  const origins = [url, local.url].map(link => new URL(link).origin)
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url())
    if (origins.includes(origin) && !pathname.includes('reader_chat')) return route.continue()
    errors.push('Unexpected request')
    return route.abort()
  })
  const state = value => page.locator('#bridge-state[data-state=' + value + ']').waitFor()
  const open = () => page.click('#agent-bridge')
  await page.goto(local.url)
  await open()
  await state('local')
  await page.fill('#bridge-question', '本地问题')
  assert.ok(await page.isDisabled('#bridge-send'))
  await page.goto(url)
  await page.click('nav [data-page=quiz]')
  await page.click('#quiz-modes [aria-controls=practice]')
  await page.click('[data-topic="code.even"]')
  await page.fill('#practice-answer', 'function solve(n) {\n  return n % 2 !== 1\n}')
  await page.click('#practice-run')
  await page.waitForSelector('#practice-feedback[data-state=fail]')
  await open()
  await state('idle')
  assert.equal(await page.innerText('#bridge-host'), 'Codex')
  const q = '负数也需要单独处理吗？先给我一个提示。'
  await page.fill('#bridge-question', q)
  assert.ok(await page.isDisabled('#bridge-send'))
  const waiting = call('bridge_wait')
  await state('listening')
  assert.equal(await page.isChecked('#bridge-share'), false)
  await page.check('#bridge-share')
  const preview = await page.textContent('#bridge-preview')
  assert.match(preview, /判断奇偶性/)
  assert.match(preview, /内置测试通过 5 \/ 6/)
  assert.doesNotMatch(preview, /n % 2|function solve/)
  await page.click('#bridge-send')
  const request = await waiting
  assert.equal(request.context, preview)
  assert.equal(request.question, q)
  const answer = '先想想整除的定义。把 −12 和 −7 分别除以 2，余数有什么区别？再看看你的判断条件能不能区分这两种情况。'
  await call('bridge_reply', { id: request.id, answer })
  await page.waitForSelector('#bridge-answer')
  assert.equal(await page.textContent('#bridge-answer'), answer)
  await state('idle')
  assert.ok(!await page.isChecked('#bridge-share'))
  if (process.env.TEACHER_PREVIEW) {
    await page.screenshot({ path: join(process.env.TEACHER_PREVIEW, 'teacher-bridge.png'), animations: 'disabled' })
  }
  const second = call('bridge_wait')
  await state('listening')
  await page.fill('#bridge-question', '再提示一下')
  await page.click('#bridge-send')
  const follow = await second
  assert.ok(!('context' in follow))
  await call('bridge_reply', { id: follow.id, answer: '<img src=x> example' })
  await page.waitForFunction(() => document.querySelector('#bridge-answer').textContent.startsWith('<img'))
  assert.equal(await page.locator('#bridge-answer img').count(), 0)
  const third = call('bridge_wait')
  await state('listening')
  await page.fill('#bridge-question', '取消这次等待')
  await page.click('#bridge-send')
  await third
  await state('answering')
  await page.click('#bridge-cancel')
  await state('idle')
  await page.click('#bridge-close')
  assert.match(await page.inputValue('#practice-answer'), /n % 2/)
  assert.deepEqual(errors, [])
  console.log('Passed local fallback, MCP + browser exchange, summary consent, plain text and cancellation')
} finally {
  await browser?.close()
  local?.close()
  await client.close()
  rmSync(root, { recursive: true, force: true })
}
