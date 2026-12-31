#!/usr/bin/env node
import { startWorkspace } from '../src/web.js'
import { localTeacher } from '../src/local.js'

const workspace = await startWorkspace(localTeacher())
console.log('Teacher · 请在本机浏览器打开下方完整链接（请勿分享）\n' + workspace.url)
console.log('可直接拖入资料，或在 Codex 会话里让 Teacher 整理讲义。保持此终端开启，按 Ctrl+C 退出。')
