import { parentPort, workerData } from 'node:worker_threads'
import variant from '@jitl/quickjs-singlefile-browser-release-sync'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import { evaluateUI } from './core/interactive.js'

const engine = await newQuickJSWASMModuleFromVariant(variant)
try {
  parentPort.postMessage({ frame: evaluateUI(engine, workerData) })
} catch (error) {
  parentPort.postMessage({ error: error.message === 'timeout' ? 'timeout' : 'invalid' })
}
