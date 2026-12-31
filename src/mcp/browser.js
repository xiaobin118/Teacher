import { spawn } from 'node:child_process'
import { join } from 'node:path'

// Only launch the URL returned by our own loopback listener. No shell, user
// arguments, external URLs, inherited stdio or logging of the access token.
export function launchBrowser(url, { platform = process.platform, env = process.env, start = spawn } = {}) {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/#[a-f0-9]{64}$/.test(url) ||
    env.SSH_CONNECTION || env.SSH_CLIENT || env.CI || env.TEACHER_NO_BROWSER === '1') return false
  let command, args
  if (platform === 'win32' && env.SystemRoot) {
    command = join(env.SystemRoot, 'System32', 'rundll32.exe')
    args = ['url.dll,FileProtocolHandler', url]
  } else if (platform === 'darwin') {
    command = '/usr/bin/open'
    args = [url]
  } else if (platform === 'linux' && (env.DISPLAY || env.WAYLAND_DISPLAY)) {
    command = 'xdg-open'
    args = [url]
  } else return false

  return new Promise(resolve => {
    const child = start(command, args, { shell: false, windowsHide: true, stdio: 'ignore' })
    const timer = setTimeout(() => resolve(true), 3000)
    child.once('error', () => finish(false))
    child.once('exit', code => finish(code === 0))
    child.unref()
    function finish(success) {
      clearTimeout(timer)
      resolve(success)
    }
  })
}
