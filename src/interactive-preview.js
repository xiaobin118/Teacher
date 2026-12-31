import { Worker } from 'node:worker_threads'

const failure = code => Object.assign(new Error(code), { code })
let running = 0

// An outer deadline also covers WASM startup and uninterruptible operations.
export async function previewUI(source) {
  if (typeof source !== 'string' || !source.trim() || source.length > 20000) throw failure('invalid')
  if (running >= 2) throw failure('busy')
  const worker = new Worker(new URL('./interactive-preview-worker.js', import.meta.url), {
    workerData: source, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 64 },
  })
  running++
  let timer
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(failure('timeout')), 5000)
      worker.once('message', ({ frame, error }) => error ? reject(failure(error)) : resolve(frame))
      worker.once('error', () => reject(failure('unavailable')))
      worker.once('exit', () => reject(failure('unavailable')))
    })
  } finally {
    clearTimeout(timer)
    try { await worker.terminate() } finally { running-- }
  }
}
