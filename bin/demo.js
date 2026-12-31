import { readFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { startWorkspace } from '../src/web.js'

// The optional README walkthrough never uses the learner's data directory.
const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-demo-'))
process.once('exit', () => rmSync(root, { recursive: true, force: true, maxRetries: 4 }))
const run = createTeacher(createDesktopStore(root))
let route = ''
if (process.argv.includes('--ui')) {
  const courseId = 'interactive-demo'
  const { sessionId } = await run('start', { courseId, goal: '互动课演示' })
  let revision = 0
  for (const [name, title] of [['poetry', '唐诗拾字'], ['binary-search', '二分查找'], ['waves', '波的干涉']]) {
    const source = readFileSync(new URL('../docs/examples/' + name + '.teacher.js', import.meta.url), 'utf8')
    const { fileId } = await run('workspace_ui', { courseId, sessionId, revision, title, source })
    route = '/ui/' + courseId + '/' + fileId
    revision++
  }
}
const demo = await startWorkspace(run, { demo: true, env: {} })
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => demo.close())
console.log('Teacher · 临时演示空间 · 退出后清除演示数据 · Ctrl+C 退出\n' + demo.url + route)
