import test from 'node:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { startWorkspace } from '../src/web.js'

// Link through the real HTTP allowlist, without evaluating browser code or
// granting the child an API token. Missing assets and renamed exports both fail.
test('the workspace and workers link with only approved same-origin modules', async t => {
  const server = await startWorkspace(() => { throw Error('unexpected API call') })
  t.after(() => server.close())
  await promisify(execFile)(process.execPath, [
    '--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', String.raw`
      import { SourceTextModule } from 'node:vm'
      import assert from 'node:assert/strict'
      const origin = process.argv[1]
      const modules = new Map()
      async function load(url) {
        const response = await fetch(url, { redirect: 'error' })
        assert.equal(response.status, 200, url)
        assert.match(response.headers.get('content-type'), /javascript/, url)
        return new SourceTextModule(await response.text(), { identifier: url })
      }
      function resolve(specifier, parent) {
        const url = new URL(specifier, parent.identifier)
        assert.equal(url.origin, origin, specifier)
        if (!modules.has(url.href)) modules.set(url.href, load(url.href))
        return modules.get(url.href)
      }
      for (const entry of ['/app.js', '/practice-worker.js', '/interactive-worker.js']) {
        const root = await resolve(entry, { identifier: origin })
        await root.link(resolve)
      }
    `, new URL(server.url).origin,
  ])
})
