#!/usr/bin/env node
import { parseJson } from '../src/parse-json.js'
import { localTeacher } from '../src/local.js'
import { commands, publicError } from '../src/service.js'

async function input(limit) {
  const chunks = []
  for await (const chunk of process.stdin) {
    limit -= chunk.length
    if (limit < 0) throw Object.assign(new Error('invalid'), { code: 'invalid' })
    chunks.push(chunk)
  }
  try {
    return parseJson(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    throw Object.assign(new Error('invalid'), { code: 'invalid' })
  }
}

try {
  const [, , command] = process.argv
  if (!command || command === '--help') {
    console.log('teacher ' + Object.keys(commands).join(' | ') + '   (one JSON object on stdin except list and dashboard)')
  } else {
    const limit = ['source_save', 'curriculum_preview', 'curriculum_apply', 'workspace_add'].includes(command) ? 16 * 1024 * 1024
      : command === 'workspace_note' ? 256 * 1024
      : ['material_apply', 'material_preview'].includes(command) ? 2 * 1024 * 1024
      : ['path', 'graph_save', 'quiz_save', 'experiment_save'].includes(command) ? 1024 * 1024 : 65536
    const result = await localTeacher()(command, ['list', 'dashboard', 'review_queue'].includes(command) ? {} : await input(limit))
    console.log(JSON.stringify(result))
  }
} catch (error) {
  console.error(JSON.stringify(publicError(error)))
  process.exitCode = 1
}
