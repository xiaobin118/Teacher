import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { executable } from '../plugins/codex-bin.mjs'
import { createInterface } from 'node:readline'
import { parseJson } from './parse-json.js'

// No course files or web access tokens in the working directory, environment
// or command line. Ask for data only. Use the CLI read-only sandbox.
export async function codexJson(prompt, signal, output, onSearch) {
  const dir = await mkdtemp(join(tmpdir(), 'teacher-generate-'))
  try {
    const schema = join(dir, 'schema.json'), result = join(dir, 'result.json')
    await writeFile(schema, JSON.stringify(output))
    const args = ['exec', '--ignore-user-config', '--ephemeral', '--skip-git-repo-check',
      '--sandbox', 'read-only', '--disable', 'shell_tool', '--disable', 'apps', '--disable', 'plugins',
      '--disable', 'hooks', '--disable', 'image_generation', '--disable', 'skill_search',
      '--enable', 'skip_host_skill_discovery', ...(onSearch ? ['--json', '-c', 'web_search="live"'] : ['-c', 'web_search="disabled"']),
      '--output-schema', schema, '-o', result, '-']
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(PATH|HOME|USERPROFILE|SYSTEMROOT|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|CODEX_HOME|LANG|PATHEXT|HOMEDRIVE|HOMEPATH|COMSPEC)$/i.test(key)))
    signal.throwIfAborted()
    await new Promise((resolve, reject) => {
      const child = spawn(executable(), args, { cwd: dir, shell: false, windowsHide: true, env, stdio: ['pipe', onSearch ? 'pipe' : 'ignore', 'ignore'] })
      if (onSearch) {
        const events = createInterface({ input: child.stdout, crlfDelay: Infinity })
        events.on('line', line => {
          try {
            const event = JSON.parse(line)
            if (event.type === 'item.completed' && event.item?.type === 'web_search') onSearch(event.item)
          } catch { /* Ignore non-event output. Never forward CLI diagnostics. */ }
        })
      }
      const stop = () => child.kill()
      signal.addEventListener('abort', stop, { once: true })
      child.stdin.on('error', () => {})
      child.stdin.end(prompt)
      child.once('error', reject)
      child.once('close', code => {
        signal.removeEventListener('abort', stop)
        if (code === 0) resolve()
        else reject(Error('unavailable'))
      })
    })
    signal.throwIfAborted()
    const raw = await readFile(result, 'utf8')
    if (raw.length > 120000) throw Error('invalid')
    return parseJson(raw)
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 3 }) }
}
