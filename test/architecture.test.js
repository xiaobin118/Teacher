import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

// Parse imports and re-exports without evaluating application code. Keep
// Node's VM flag local to the parser so plain `node --test` works on Node 22.
const graph = new Map(JSON.parse(execFileSync(process.execPath, [
  '--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', String.raw`
    import { readdirSync, readFileSync } from 'node:fs'
    import { relative, sep } from 'node:path'
    import { fileURLToPath, pathToFileURL } from 'node:url'
    import { SourceTextModule } from 'node:vm'

    const name = path => relative('.', path).split(sep).join('/')
    const files = readdirSync('.', { recursive: true }).filter(file => /\.m?js$/.test(file))
    const graph = files.sort().map(file => {
      const url = pathToFileURL(file)
      const mod = new SourceTextModule(readFileSync(file, 'utf8'), { identifier: url.href })
      const imports = mod.moduleRequests?.map(r => r.specifier) ?? mod.dependencySpecifiers
      const dependencies = imports.filter(s => s.startsWith('./') || s.startsWith('../'))
        .map(s => name(fileURLToPath(new URL(s, url))))
      return [name(file), dependencies]
    })
    process.stdout.write(JSON.stringify(graph))
  `,
], { cwd: new URL('../src/', import.meta.url), encoding: 'utf8' })))

test('core depends only on core, and shared contracts stay below application services', () => {
  for (const [file, dependencies] of graph) {
    for (const dependency of dependencies) {
      const edge = file + ' -> ' + dependency
      if (file.startsWith('core/')) assert.ok(dependency.startsWith('core/'), edge)
      if (file.startsWith('shared/')) assert.match(dependency, /^(core|shared)\//, edge)
    }
  }
})

test('relative static imports and re-exports within src are acyclic', () => {
  const done = new Set()
  const path = []
  function visit(file) {
    if (done.has(file)) return
    const start = path.indexOf(file)
    if (start !== -1) assert.fail('Dependency cycle: ' + [...path.slice(start), file].join(' -> '))
    path.push(file)
    for (const dependency of graph.get(file)) {
      if (graph.has(dependency)) visit(dependency)
    }
    path.pop()
    done.add(file)
  }
  for (const file of graph.keys()) visit(file)
})

test('quiz and MCP internals are reached through their public entry points', () => {
  const entry = { quiz: 'quiz-service.js', mcp: 'mcp.js' }
  for (const [file, dependencies] of graph) {
    for (const dependency of dependencies) {
      const edge = file + ' -> ' + dependency
      for (const [folder, facade] of Object.entries(entry)) {
        if (dependency.startsWith(folder + '/')) {
          assert.ok(file === facade || file.startsWith(folder + '/'), edge)
        }
      }
      // Only the quiz service coordinates persistence with scoring and projections.
      if (dependency === 'quiz/repository.js') assert.equal(file, entry.quiz, edge)
      if (file.startsWith('quiz/')) assert.match(dependency, /^(quiz|core|shared)\//, edge)
    }
  }
})
