import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const dir = mkdtempSync(join(realpathSync(tmpdir()), 'teacher-real-cs336-'))
const client = new Client({ name: 'codex', version: 'test' })
const transport = new StdioClientTransport({
  command: process.execPath, args: [fileURLToPath(new URL('../bin/mcp.js', import.meta.url))],
  env: { TEACHER_DATA_DIR: dir },
})
let updates = 0
async function call(name, data) {
  const result = await client.callTool({ name: 'teacher_' + name, arguments: data }, undefined, {
    timeout: 90000,
    onprogress({ progress, total }) {
      if (name === 'start') {
        updates++
        console.log('Processed', progress, '/', total)
      }
    },
  })
  assert.ok(!result.isError, result.content[0].text)
  return JSON.parse(result.content[0].text)
}
try {
  await client.connect(transport)
  const args = { courseId: 'stanford-cs336', goal: 'CS336 Language Modeling from Scratch',
    topics: ['cs336.bpe'], language: 'en' }
  assert.equal((await call('learning_plan', { goal: 'CS336' })).install.tool, 'teacher_start')
  const { installation } = await call('start', args)
  console.log(installation)
  assert.equal(installation.installed, 22)
  assert.equal(installation.routeUnits, 19)
  assert.equal(installation.completed, 0)
  assert.ok(updates >= 22)
  const { courseId, route } = await call('learning_plan', { goal: 'CS336' })
  assert.equal(courseId, args.courseId)
  const { id, digest } = route.units[0].sources[1]
  const { hits } = await call('library_search', { sources: [{ id, digest }], query: 'train_bpe' })
  assert.ok(hits.some(hit => hit.text.includes('train_bpe')))
  const items = (await call('library_list', { courseId })).items
  assert.equal(items.length, 23)
  const again = await call('start', args)
  assert.equal(again.installation.installed, 22)
  assert.deepEqual((await call('library_list', { courseId })).items, items)
  console.log('Verified 22 official documents, progress, BPE body lookup and repeat installation')
} finally {
  try { await client.close() } finally { rmSync(dir, { recursive: true, force: true }) }
}
