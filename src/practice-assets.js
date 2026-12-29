import { readdirSync } from 'node:fs'

// Use the browser ESM builds from the pinned packages. Only their entry
// points and hashed runtime chunks are served, never arbitrary npm paths.
export function addPracticeAssets(assets) {
  const packages = [
    ['core', 'quickjs-emscripten-core'],
    ['browser', '@jitl/quickjs-singlefile-browser-release-sync'],
  ]
  for (const [folder, name] of packages) {
    const base = new URL('.', import.meta.resolve(name))
    for (const file of readdirSync(base)) {
      if (/^(?:index|ffi|(?:chunk|module|emscripten-module\.browser)-[A-Z0-9]+)\.mjs$/.test(file)) {
        assets.set('/quickjs/' + folder + '/' + file, new URL(file, base))
      }
    }
  }
  assets.set('/quickjs/ffi-types.mjs', new URL(import.meta.resolve('@jitl/quickjs-ffi-types')))
}

// Module workers do not inherit the page's import map.
export function resolvePracticeImports(data) {
  return data.toString('utf8').replaceAll('"@jitl/quickjs-ffi-types"', '"/quickjs/ffi-types.mjs"')
}
