import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DSH_BASELINE } from '../src/adapters/dsh.js'

// Default to the lockfile-pinned release. Override only with a trusted checkout.
const upstream = process.env.DSH_UPSTREAM ?? fileURLToPath(new URL('../node_modules/dsh-quiz-tutorial/', import.meta.url))
export function upstreamModule(path) {
  const manifest = JSON.parse(readFileSync(resolve(upstream, 'package.json'), 'utf8'))
  assert.equal(manifest.name, DSH_BASELINE.name)
  assert.equal(manifest.version, DSH_BASELINE.version)
  return import(pathToFileURL(resolve(upstream, path)).href)
}

export function quizStore(courseId = 'gd') {
  let state = null
  const store = {
    sessionId: 'session',
    read: id => id === courseId ? { session: { sessionId: store.sessionId } } : null,
    readResource: key => {
      assert.equal(key, 'quizzes')
      return state
    },
    writeResource: (key, revision, value) => {
      assert.equal(key, 'quizzes')
      assert.equal(state?.revision ?? 0, revision)
      return state = { revision: revision + 1, value }
    },
  }
  return store
}
