import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createServer } from '../src/mcp.js'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'

const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-interactive-'))
const run = createTeacher(createDesktopStore(root))
const server = createServer(run)
const client = new Client({ name: 'Codex', version: '1' })
const [a,b] = InMemoryTransport.createLinkedPair()
let browser
try {
  await server.connect(a)
  await client.connect(b)
  const save = args => client.callTool({ name: 'teacher_ui_save', arguments: args })
  const invalid = await save({ title: 'bad', source: 'function render(){return {state:{},blocks:[{type:"html"}]}}' })
  assert.ok(invalid.isError)
  assert.deepEqual(await run('list', {}), [])
  let courseId
  const links = {}
  for (const [name,title] of [['waves','波的干涉'],['binary-search','二分查找'],['poetry','唐诗意象']]) {
    const source = readFileSync(new URL('../docs/examples/' + name + '.teacher.js', import.meta.url), 'utf8')
    const reply = await save({ courseId, title, source })
    assert.ok(!reply.isError, 'Could not save ' + name)
    const result = JSON.parse(reply.content[0].text)
    courseId = result.courseId
    links[name] = result.url
    if (name === 'waves') {
      const duplicate = JSON.parse((await save({ courseId, title, source })).content[0].text)
      assert.ok(!duplicate.added && duplicate.fileId === result.fileId)
    }
  }
  const before = await run('list', {})
  assert.equal(before.length, 1)
  const channel = process.env.TEACHER_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
  browser = await chromium.launch({ channel, headless: true })
  const page = await browser.newPage({ viewport: { width: 1320, height: 940 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', () => errors.push('error'))
  async function capture(name) {
    if (!process.env.TEACHER_GUIDE) return
    mkdirSync(process.env.TEACHER_GUIDE, { recursive: true })
    await page.screenshot({ path: join(process.env.TEACHER_GUIDE, name + '.png') })
  }
  const find = id => page.locator('[data-interactive-id="' + id + '"]')
  const show = name => page.goto(links[name]).catch(() => { throw Error('Activity URL failed') })
  await show('waves')
  await find('phase').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await capture('waves')
  await find('phase').fill('180')
  await page.getByText(/处处抵消/).waitFor()
  await page.click('[data-interactive-reset]')
  await page.waitForFunction(() => document.querySelector('[data-interactive-id=phase]')?.value === '60')
  await show('binary-search')
  for (let i = 1; i <= 4; i++) {
    await find('next').click()
    await page.locator('.interactive tr').nth(i).waitFor()
    if (i === 2) await capture('binary-search')
  }
  await page.getByText(/找到了下标 7/).waitFor()
  await show('poetry')
  await find('moon').click()
  await page.getByText(/找对了/).waitFor()
  await capture('poetry')
  await find('next').click()
  await find('river').waitFor()
  await page.setViewportSize({ width: 360, height: 740 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  await page.reload()
  await find('moon').waitFor()
  await page.setViewportSize({ width: 1320, height: 940 })
  await page.click('nav [data-page=home]')
  await page.fill('#personal-query', '波的干涉')
  await page.locator('.personal-result').filter({ has: page.getByText('波的干涉', { exact: true }) }).first().click()
  await find('phase').waitFor()
  assert.deepEqual(await run('list', {}), before)
  assert.deepEqual(errors, [])
  console.log('Passed dynamic lessons, isolation, deep links, reloading and mobile layout')
} finally {
  await browser?.close()
  await client.close()
  rmSync(root, { recursive: true, force: true })
}
