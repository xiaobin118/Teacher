import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDesktopStore } from '../src/adapters/desktop.js'
import { createTeacher } from '../src/service.js'
import { startWorkspace } from '../src/web.js'

// The optional README walkthrough never uses the learner's data directory.
const root = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-demo-'))
process.once('exit', () => rmSync(root, { recursive: true, force: true, maxRetries: 4 }))
const demo = await startWorkspace(createTeacher(createDesktopStore(root)), { demo: true, env: {} })
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => demo.close())
console.log('Teacher · 临时演示空间 · 退出后清除演示数据 · Ctrl+C 退出\n' + demo.url)
