import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { launchBrowser } from '../src/mcp/browser.js'
import { createWorkspace } from '../src/mcp/workspace.js'

const url = 'http://127.0.0.1:1234/#' + 'a'.repeat(64)
test('browser launch is confined to local, interactive desktops and a workspace URL', async () => {
  for (const [platform, env, command] of [
    ['linux', { DISPLAY: ':0' }, 'xdg-open'],
    ['win32', { SystemRoot: 'C:/Windows' }, 'rundll32.exe'],
    ['darwin', {}, '/usr/bin/open'],
  ]) {
    const start = (program, args, options) => {
      assert.ok(program.endsWith(command))
      assert.equal(args.at(-1), url)
      assert.equal(options.shell, false)
      const child = new EventEmitter()
      child.unref = () => queueMicrotask(() => child.emit('exit', 0))
      return child
    }
    assert.equal(await launchBrowser(url, { platform, env, start }), true)
    for (const link of ['https://example.org', url + '&open', url + '/']) {
      assert.equal(await launchBrowser(link, { platform, env, start: assert.fail }), false)
    }
  }
  for (const env of [{}, { DISPLAY: '0', SSH_CONNECTION: 'x' }, { WAYLAND_DISPLAY: '1', TEACHER_NO_BROWSER: '1' }]) {
    assert.equal(await launchBrowser(url, { platform: 'linux', env, start: assert.fail }), false)
  }
  const start = () => {
    const child = new EventEmitter()
    child.unref = () => queueMicrotask(() => child.emit('error', Error('unavailable')))
    return child
  }
  assert.equal(await launchBrowser(url, { platform: 'darwin', env: {}, start }), false)
})

test('a failed launcher preserves workbench access', async t => {
  const workspace = createWorkspace(assert.fail, () => 'Codex', () => { throw Error('private') })
  t.after(workspace.close)
  assert.equal(await workspace.show(), 'unavailable')
  assert.match((await workspace.open()).url, /^http:\/\/127\.0\.0\.1:/)
})
