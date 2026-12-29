import variant from '/quickjs/browser/index.mjs'
import { newQuickJSWASMModuleFromVariant } from '/quickjs/core/index.mjs'
import { runTests } from './src/core/practice-runner.js'

self.onmessage = async ({ data }) => {
  try {
    const engine = await newQuickJSWASMModuleFromVariant(variant)
    self.postMessage(runTests(engine, data.id, data.source, data.extra))
  } catch {
    self.postMessage({ unavailable: true })
  }
}
