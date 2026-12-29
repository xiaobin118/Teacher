import { chromium } from 'playwright-core'
import { startWorkspace } from '../src/web.js'
import { createTeacher } from '../src/service.js'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

// Isolate course files, notebook entries and the browser profile from the learner.
const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-campus-ui-'))
const run = createTeacher(createDesktopStore(root))
const channel = process.env.TEACHER_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
let server, browser
try {
  server = await startWorkspace(run)
  browser = await chromium.launch({ channel, headless: true })
  const desktop = { width: 1320, height: 850 }
  const page = await browser.newPage({ viewport: desktop })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => {
    // Each new course opens with an expected 404 for its missing curriculum.
    if (msg.type() === 'error' && !msg.text().includes('404')) errors.push(msg.text().slice(0, 100))
  })
  await page.route('**/api/site_fetch', route => {
    errors.push('Unexpected online import')
    return route.abort()
  })

  async function openCourse(id) {
    await page.click('.course-link:has-text("' + id + '")')
    await page.click('#lesson [data-page=campus]')
  }
  async function preview(name) {
    if (!process.env.TEACHER_PREVIEW) return
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: join(process.env.TEACHER_PREVIEW, 'teacher-' + name + '.png'), fullPage: true, animations: 'disabled' })
  }
  async function checkWidth(stage) {
    for (const width of [desktop.width, 768, 390, 320]) {
      await page.setViewportSize({ ...desktop, width })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, stage + ' at ' + width)
      if (stage === 'campus' && width === 390) await preview('campus-mobile')
    }
    await page.setViewportSize(desktop)
  }
  async function apply() {
    assert.ok(await page.isDisabled('#campus-apply'))
    await page.check('#campus-reviewed')
    await page.click('#campus-apply')
    await page.waitForSelector('#campus-text:not(:empty)')
  }

  const courseId = 'os-book'
  const { sessionId } = await run('start', { courseId, goal: '理解分页和地址转换' })
  await run('start', { courseId: 'systems-site', goal: '按课程网页学习系统设计' })
  await run('start', { courseId: 'pdf-notes', goal: '阅读计算机体系结构讲义' })
  await page.goto(server.url)
  await openCourse(courseId)
  const titles = ['虚拟地址与物理地址', '地址转换缓存', '页面置换', '访问顺序练习']
  const content = [
    '# ' + titles[0], '虚拟地址由虚拟页号和页内偏移组成。',
    '## ' + titles[1], 'TLB 缓存近期使用的地址映射。\n如果 TLB 未命中，处理器还可以查询页表。',
    '# ' + titles[2], '内存不足时，操作系统需要选择换出的页面。',
    '## ' + titles[3], '页面访问记录：' + '1 → 2 → 3 → 1 → '.repeat(160) + '4。请统计缺页次数。',
  ].join('\n')
  await page.setInputFiles('#campus-file', { name: '操作系统 · 虚拟内存.md', mimeType: 'text/markdown', buffer: Buffer.from(content) })
  await page.waitForFunction(() => document.querySelector('#campus-title').value === '操作系统 · 虚拟内存')
  assert.equal(await page.inputValue('#campus-content'), content)
  await checkWidth('import')
  await page.click('#campus-preview')
  await page.waitForSelector('.campus-preview li')
  assert.deepEqual(await page.locator('.campus-preview strong').allTextContents(), titles)
  await assert.rejects(run('curriculum_open', { courseId, sessionId }), { code: 'not_found' })
  await checkWidth('outline')
  await apply()
  assert.match(await page.textContent('#campus-text'), /页内偏移/)
  assert.ok(await page.isHidden('#campus-prev'))
  assert.ok(await page.isHidden('#campus-topic'))
  assert.ok(await page.isVisible('#campus-after'))
  await page.click('#campus-after')
  await page.waitForSelector('#campus-text:has-text("TLB")')
  assert.doesNotMatch(await page.textContent('#campus-text'), /##|地址转换缓存/)
  await page.click('#campus-before')
  await page.waitForSelector('#campus-text:has-text("页内偏移")')
  await page.click('[data-unit-id=u4]')
  await page.click('#campus-reading')
  assert.ok(await page.isHidden('.campus-outline'))
  assert.ok(await page.isHidden('#campus-extras'))
  assert.equal(await page.getAttribute('#campus-reading', 'aria-pressed'), 'true')
  await checkWidth('reading mode')
  await page.click('#campus-next')
  await page.waitForSelector('#campus-text:has-text("请统计缺页次数")')
  assert.ok(await page.isDisabled('#campus-next'))
  await page.click('#campus-prev')
  await page.waitForSelector('#campus-text:has-text("页面访问记录")')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.campus-outline')
  assert.equal(await page.getAttribute('#campus-reading', 'aria-pressed'), 'false')
  await page.fill('#campus-search', '缓存')
  assert.equal(await page.locator('.campus-unit').count(), 1)
  await page.click('[data-unit-id=u2]')
  await page.fill('#campus-search', '')
  await page.waitForSelector('#campus-text:has-text("TLB")')
  const topic = 'os.tlb'
  await page.click('#campus-settings summary')
  await page.fill('#campus-topic', topic)
  assert.ok(await page.isDisabled('#campus-study'))
  await page.click('#campus-settings summary')
  await page.waitForSelector('#campus-study:enabled')
  await page.click('#campus-settings summary')
  assert.equal(await page.inputValue('#campus-topic'), topic)
  await page.click('#campus-save')
  await page.waitForSelector('#campus-study:enabled')
  await page.click('#campus-settings summary')
  await page.click('#campus-star')
  await page.waitForSelector('#campus-star[aria-pressed=true]')
  await page.click('#campus-personal')
  await page.waitForSelector('#campus-personal[aria-pressed=true]')
  assert.equal(await page.locator('.campus-unit').first().getAttribute('data-unit-id'), 'u2')
  await checkWidth('campus')
  await preview('campus')
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.isHidden('.campus-list'))
  await page.click('#campus-browse')
  await page.click('[data-unit-id=u1]')
  await page.waitForSelector('#campus-text:has-text("页内偏移")')
  assert.ok(await page.isHidden('.campus-list'))
  await page.click('#campus-browse')
  await page.click('[data-unit-id=u2]')
  await page.setViewportSize(desktop)
  await page.click('summary:has-text("资料关联")')
  await page.fill('[placeholder^="资料名称"]', 'Lecture 2 slides')
  await page.fill('#campus-extras input[type="text"]:not([placeholder^="资料名称"]), #campus-extras input[placeholder^="https:"]', 'https://example.org/lecture2')
  await page.click('button:has-text("关联至本单元")')
  await page.waitForSelector('.campus-links a[href="https://example.org/lecture2"]')
  await page.click('button:has-text("移除 · Lecture 2 slides")')
  await page.waitForSelector('.campus-links a[href="https://example.org/lecture2"]', { state: 'detached' })
  await page.click('summary:has-text("课程学习变化")')
  await page.waitForSelector('strong:has-text("可比较的知识点")')
  await page.click('summary:has-text("先修关系与跨课连接")')
  await page.waitForSelector('button:has-text("查看全局图谱")')
  await checkWidth('unit guide')
  await page.click('#campus-complete')
  await page.waitForSelector('#campus-complete[aria-pressed=true]')
  await page.click('#campus-official')
  await page.waitForSelector('#campus-official[aria-pressed=true]')
  assert.equal(await page.locator('.campus-unit').first().getAttribute('data-unit-id'), 'u1')
  await page.waitForSelector('[data-unit-id=u2] .campus-done')

  await page.reload()
  await openCourse(courseId)
  await page.waitForSelector('.campus-head progress[value="1"][max="4"]')
  await page.click('[data-unit-id=u2]')
  assert.equal(await page.inputValue('#campus-topic'), topic)
  for (const id of ['official', 'star', 'complete']) {
    assert.equal(await page.getAttribute('#campus-' + id, 'aria-pressed'), 'true', id)
  }

  const target = { courseId, sessionId, topic }
  await page.click('#reflection summary')
  await page.waitForSelector('#reflection-save:enabled')
  assert.match(await page.inputValue('#reflection-question'), /地址转换缓存/)
  assert.equal(await page.isChecked('#reflection-share'), false)
  await page.fill('#reflection-answer', '我还需要复习页表结构。')
  await page.click('#reflection-save')
  await page.waitForSelector('.reflection-item[data-status=private]')
  assert.deepEqual(await run('reasoning_pending', target), { item: null })
  const answer = '我以为 TLB 未命中就要从磁盘读取页面。'
  await page.fill('#reflection-answer', answer)
  await page.check('#reflection-share')
  await page.click('#reflection-save')
  await page.waitForSelector('.reflection-item[data-status=pending]')
  assert.equal(await page.isChecked('#reflection-share'), false)
  assert.doesNotMatch(await page.textContent('#reflection-prompt'), /复习页表结构|从磁盘读取/)
  await checkWidth('shared reflection')
  const { revision, item } = await run('reasoning_pending', target)
  assert.equal(item.answer, answer)
  const evidence = 'TLB 未命中就要从磁盘读取页面'
  await run('reasoning_propose', { ...target, revision, id: item.id, evidence,
    hypothesis: '你可能把 TLB 未命中和缺页当成了同一件事。',
    suggestion: '假设目标页仍在内存中，画出处理器查页表的步骤。' })
  await page.click('#reflection-refresh')
  await page.waitForSelector('.reflection-item[data-status=proposed]')
  assert.equal(await page.textContent('.reflection-feedback blockquote'), evidence)
  await checkWidth('feedback')
  await preview('reflection')
  await page.click('#reflection [data-action=accept]')
  await page.waitForSelector('.reflection-item[data-status=accepted]')
  assert.deepEqual((await run('reasoning_list', target)).items.map(row => row.status), ['accepted', 'private'])
  await page.click('#campus-study')
  await page.waitForSelector('#lesson .daily-revisit:has-text("地址转换缓存")')
  assert.deepEqual((await run('context', { courseId })).study, { unitId: 'u2', topic, track: 'official' })
  await page.click('#lesson .daily-revisit button:has-text("返回课程路线")')
  await page.click('#campus-clear')
  await page.waitForSelector('#campus-clear', { state: 'hidden' })
  assert.equal((await run('context', { courseId })).study, undefined)
  await page.click('[data-unit-id=u2]')
  await page.click('#reflection summary')
  await page.waitForSelector('.reflection-item[data-status=accepted]')
  assert.equal(await page.locator('#reflection [data-action=accept]').count(), 0)
  await page.click('#campus-settings summary')
  await page.fill('#campus-topic', 'new.topic')
  await page.click('#campus-save')
  await page.waitForSelector('.unit-history select')
  await page.selectOption('.unit-history select', topic)
  await page.click('#reflection summary')
  await page.waitForSelector('.reflection-item[data-status=private]')

  await page.reload()
  await openCourse('systems-site')
  const html = '<h1>操作系统</h1><h2>进程调度</h2><p>时间片 <a href="week1.pdf">课堂讲义</a></p>' +
    '<script>ignoreMe()</script><h2>文件系统</h2><p>目录结构</p>'
  await page.setInputFiles('#campus-file', { name: '课程安排.html', mimeType: 'text/html', buffer: Buffer.from(html) })
  await page.waitForSelector('#campus-url')
  assert.equal(await page.inputValue('#campus-kind'), 'website')
  await page.fill('#campus-url', 'https://example.edu/spring/schedule')
  await page.click('#campus-preview')
  await page.waitForSelector('.campus-preview li')
  assert.deepEqual(await page.locator('.campus-preview strong').allTextContents(), ['进程调度', '文件系统'])
  await apply()
  assert.match(await page.textContent('#campus-text'), /时间片/)
  assert.doesNotMatch(await page.textContent('#campus-text'), /ignoreMe|目录结构/)
  assert.equal(await page.getAttribute('.campus-reader .campus-links a', 'href'), 'https://example.edu/spring/week1.pdf')
  await checkWidth('website')

  const book = await browser.newPage()
  await book.setContent('<h1>Chapter 1</h1><p>Virtual memory maps pages to frames.</p>')
  const pdf = await book.pdf()
  await book.close()
  await page.reload()
  await openCourse('pdf-notes')
  await page.setInputFiles('#campus-file', { name: 'Notes.pdf', mimeType: 'application/pdf', buffer: pdf })
  await page.waitForFunction(() => /frames/.test(document.querySelector('#campus-content').value), null, { timeout: 25000 })
  await page.click('#campus-preview')
  await apply()
  assert.match(await page.textContent('#campus-text'), /frames/)
  await page.click('.rail [data-page=lab]')
  await page.selectOption('#lab header select', { label: '逐行读码 · 条件累加' })
  const current = '#lab [data-trace-code] [aria-current=step]'
  assert.equal(await page.getAttribute(current, 'data-line'), '1')
  await page.fill('#lab [name=guess]', '0')
  await page.click('#lab [type=submit]')
  assert.equal(await page.getAttribute(current, 'data-line'), '2')
  await page.click('#lab [data-trace-variant="1"]')
  assert.equal(await page.getAttribute(current, 'data-line'), '1')
  await checkWidth('trace')
  assert.deepEqual(errors, [])
  console.log('Passed curriculum imports, paging, shared progress, reflection consent and feedback, and mobile layouts')
} finally {
  server?.close()
  await browser?.close()
  rmSync(root, { recursive: true, force: true })
}
