import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'

export function executable() {
  // Windows npm installs command shims. Avoid passing arguments to a shell.
  if (process.env.CODEX_BIN) {
    assert.ok(isAbsolute(process.env.CODEX_BIN))
    return process.env.CODEX_BIN
  }
  if (process.platform !== 'win32') return 'codex'
  const target = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
  for (const dir of process.env.PATH.split(delimiter).filter(isAbsolute)) {
    const npm = join(dir, 'node_modules/@openai/codex')
    const vendor = join(npm, 'node_modules/@openai/codex-win32-' + process.arch, 'vendor', target + '-pc-windows-msvc')
    for (const path of [join(dir, 'codex.exe'), join(vendor, 'bin/codex.exe'), join(vendor, 'codex/codex.exe')]) {
      if (existsSync(path)) return path
    }
  }
  throw Error()
}
