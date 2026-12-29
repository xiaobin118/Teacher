#!/usr/bin/env node
import { startWorkspace } from '../src/web.js'
import { localTeacher } from '../src/local.js'

const workspace = await startWorkspace(localTeacher())
console.log('Teacher · private local link · Ctrl+C to stop\n' + workspace.url)
