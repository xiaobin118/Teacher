import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { codeProblem } from '../src/core/practice-code.js'
import { createTeacher } from '../src/service.js'
import { startWorkspace } from '../src/web.js'

const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-practice-ui-'))
const channel = process.env.TEACHER_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
const desktops = [{ width: 1320, height: 850 }, { width: 1440, height: 900 },
  { width: 1280, height: 720 }, { width: 1024, height: 600 }]
let server, browser
try {
  const run = createTeacher(createDesktopStore(root))
  server = await startWorkspace(run, { demo: true, env: {} })
  const { origin } = new URL(server.url)
  browser = await chromium.launch({ channel, headless: true })
  const context = await browser.newContext({ viewport: desktops[0], serviceWorkers: 'block' })
  const errors = []
  // Block unexpected destinations before the browser or a worker can reach them.
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin && !['/api/site_fetch', '/api/reader_chat'].includes(url.pathname)) {
      return route.continue()
    }
    errors.push('Unexpected request to ' + url.origin + url.pathname)
    return route.abort()
  })
  await context.routeWebSocket('**/*', socket => {
    errors.push('Unexpected WebSocket connection')
    return socket.close()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => {
    if (msg.type() === 'error' && !msg.text().includes('404')) errors.push(msg.text().slice(0, 160))
  })
  const nav = page.getByRole('button', { name: '测验练习', exact: true })
  const calculations = page.getByRole('button', { name: '计算与编程', exact: true })
  const decks = page.getByRole('button', { name: '课程题集', exact: true })
  const answer = page.locator('#practice-answer')
  const runButton = page.locator('#practice-run')
  const even = page.locator('#practice [data-topic="code.even"]')
  const panel = page.locator('.practice-panel')
  async function checkColumns(stage) {
    const metrics = await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const root = document.scrollingElement
      const bottoms = ['#sidebar', '.practice-menu', '.practice-panel'].map(
        selector => document.querySelector(selector).getBoundingClientRect().bottom)
      return { width: innerWidth, height: innerHeight, bottoms,
        overflow: [root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight],
        scroll: [scrollX, scrollY] }
    })
    const edges = [...metrics.bottoms, metrics.height]
    const label = stage + ' ' + JSON.stringify(metrics)
    assert.ok(Math.max(...edges) - Math.min(...edges) <= 1, label)
    assert.deepEqual(metrics.overflow, [0, 0], label)
    assert.deepEqual(metrics.scroll, [0, 0], label)
    console.log(label)
  }
  async function preview(name, target) {
    if (!process.env.TEACHER_PREVIEW) return
    assert.ok(await target.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight),
      'Results below viewport in ' + name)
    assert.ok(await answer.evaluate(el => el.getBoundingClientRect().top >=
      el.closest('.practice-panel').getBoundingClientRect().top - 1), 'Editor clipped in ' + name)
    await page.screenshot({ path: join(process.env.TEACHER_PREVIEW, name), animations: 'disabled', fullPage: false })
  }
  async function checkReachable(target, label) {
    await target.scrollIntoViewIfNeeded()
    const visible = await target.evaluate(el => {
      const bounds = el.closest('.practice-panel').getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      const center = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      return rect.height > 0 && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1 && el.contains(center)
    })
    assert.ok(visible, label + ' clipped at ' + JSON.stringify(page.viewportSize()))
  }
  async function submit(text, state, message) {
    await answer.fill(text)
    await runButton.click()
    const result = page.locator('#practice-feedback[data-state=' + state + ']')
    // Two consecutive failures must each report their own diagnostic.
    await (message ? result.filter({ hasText: message }) : result).waitFor()
  }

  await page.goto(server.url)
  assert.equal(await page.locator('nav [data-page=practice]').count(), 0)
  await nav.click()
  assert.equal(await decks.getAttribute('aria-pressed'), 'true')
  await calculations.click()
  assert.equal(await nav.getAttribute('aria-current'), 'page')
  assert.equal(await calculations.getAttribute('aria-pressed'), 'true')
  assert.ok(await page.locator('#quiz-decks').isHidden())
  await page.click('[data-topic=derivative]')
  const prompt = page.locator('#practice-prompt')
  const original = await prompt.innerText()
  assert.ok(original.trim(), 'Expected a derivative exercise')
  await submit('0', 'fail')
  for (const id of ['gradient', 'probability']) {
    await page.click('[data-topic="' + id + '"]')
    await submit('-1000', 'fail')
  }
  for (const id of ['derivative', 'gradient', 'probability', 'derivative']) {
    await page.getByRole('button', { name: /重练错题/ }).click()
    assert.equal(await page.locator('.practice-item[aria-current=step]').getAttribute('data-topic'), id)
  }
  await submit('11', 'pass')
  await page.getByRole('button', { name: '清空', exact: true }).click()
  assert.doesNotMatch(await page.locator('[data-topic="derivative"]').innerText(), /通过/)
  await page.click('#practice details summary:has-text("给我提示")')
  await submit('2 * 2 * 2 + 3 = 11', 'pass')
  assert.match(await page.locator('[data-topic="derivative"]').innerText(), /辅助通过/)
  await page.click('#practice details summary:has-text("解题步骤")')
  await checkColumns('Math with solution')
  await preview('teacher-math.png', page.locator('#practice-feedback'))
  await page.click('#practice-variant')
  await page.waitForFunction(previous => {
    const current = document.querySelector('#practice-prompt')?.innerText
    return current?.trim() && current !== previous
  }, original)
  await page.locator('#practice-feedback[data-state=pass]').waitFor({ state: 'hidden' })
  assert.equal(await answer.inputValue(), '')

  await even.click()
  await page.locator('textarea#practice-answer').waitFor()
  await submit('function solve(n) { return true }', 'fail')
  assert.match(await page.locator('#practice-results details[open] pre').innerText(), /false[\s\S]+true/)
  await submit('function solve(n) { return ( }', 'fail', /语法/)
  await submit('function solve(n) { while (true) {} }', 'fail', /超时/)
  const { solution, tests } = codeProblem('code.even')
  await submit(solution, 'pass')
  const results = page.locator('#practice-results')
  await results.waitFor()
  const details = await results.textContent()
  for (const { label } of tests) assert.ok(details.includes(label), 'Missing test case ' + label)
  await preview('teacher-practice.png', results.locator('summary').first())
  await decks.click()
  assert.ok(await panel.isHidden())
  await page.locator('#quiz-decks [data-refresh-list]').waitFor()
  await calculations.click()
  assert.equal(await answer.inputValue(), solution)
  assert.equal(await results.locator('details').count(), tests.length)
  await page.click('#practice-custom summary')
  await page.fill('#practice-args', '[-80]')
  await page.fill('#practice-expected', 'false')
  await runButton.click()
  await page.locator('#practice-results details[open]').filter({ hasText: /自定义/ }).waitFor()
  await page.fill('#practice-expected', 'true')
  await runButton.click()
  await page.locator('#practice-results details').filter({ hasText: /通过.*自定义/ }).waitFor()
  const last = results.locator('details').last()
  assert.equal(await results.locator('details').count(), tests.length + 1)
  await last.locator('summary').click()
  const reference = panel.locator('details').filter({ has: page.getByText('参考实现', { exact: true }) })
  await reference.locator('summary').click()
  assert.equal(await reference.locator('pre').innerText(), solution)
  assert.ok(await page.locator('#practice-custom[open]').isVisible())
  for (const size of desktops) {
    await page.setViewportSize(size)
    await panel.evaluate(el => { el.scrollTop = 0 })
    await checkColumns('Code with results and reference')
    // A wheel gesture must scroll the panel itself, even on a short display.
    await panel.hover({ position: { x: 12, y: 12 } })
    await page.mouse.wheel(0, 10000)
    await page.waitForFunction(() => {
      const p = document.querySelector('.practice-panel')
      return p.scrollTop > 0 && p.scrollHeight - p.clientHeight - p.scrollTop <= 1
    })
    await checkReachable(last.locator('pre'), 'Last test result')
    await checkReachable(reference.locator('pre'), 'Reference implementation')
    await checkColumns('Scrolled code')
  }
  await page.click('.practice-menu [data-topic="code.causal"]')
  assert.equal(await panel.evaluate(el => el.scrollTop), 0, 'New task should start at the prompt')
  await page.click('.practice-menu [data-topic="derivative"]')
  await page.locator('textarea.practice-math').waitFor()
  for (const size of desktops) {
    await page.setViewportSize(size)
    await checkColumns('Back to math')
  }
  await page.setViewportSize(desktops[0])

  await page.reload()
  await nav.click()
  await calculations.click()
  await even.click()
  await page.locator('textarea#practice-answer').waitFor()
  assert.equal(await answer.inputValue(), solution)
  await page.getByRole('button', { name: '恢复模板' }).click()
  assert.doesNotMatch(await even.innerText(), /通过/)
  for (const id of ['code.gcd', 'code.prefix', 'code.search', 'code.roundrobin', 'code.causal']) {
    await page.click('[data-topic="' + id + '"]')
    await submit(codeProblem(id).solution, 'pass')
  }
  await page.click('nav [data-page=home]')
  assert.ok(await calculations.isHidden())
  await nav.click()
  assert.equal(await decks.getAttribute('aria-pressed'), 'true')
  assert.deepEqual(errors, [])
  console.log('Passed desktop math, variants, JavaScript errors, timeout recovery, test results, draft reload and network isolation')
} finally {
  server?.close()
  await browser?.close()
  rmSync(root, { recursive: true, force: true })
}
