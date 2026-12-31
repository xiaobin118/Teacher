import variant from '/quickjs/browser/index.mjs'
import { newQuickJSWASMModuleFromVariant } from '/quickjs/core/index.mjs'
import { evaluateUI } from './src/core/interactive.js'

const moduleReady = newQuickJSWASMModuleFromVariant(variant)
self.onmessage = async ({ data }) => {
  try {
    const engine = await moduleReady
    const frame = evaluateUI(engine, data.source, data.state, data.event)
    self.postMessage({ frame })
  } catch (error) {
    self.postMessage({ error: error.message === 'timeout' ? 'timeout' : 'invalid' })
  }
}
