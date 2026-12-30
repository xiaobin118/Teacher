#!/usr/bin/env node
import { startWorkspace } from '../src/web.js'
import { localTeacher } from '../src/local.js'

const workspace = await startWorkspace(localTeacher())
console.log('Teacher · 请在本机浏览器打开下方完整链接（请勿分享）\n' + workspace.url)
console.log('首次使用：输入学习目标，导入资料或创建课程。保持此终端开启，按 Ctrl+C 退出。')
