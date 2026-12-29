import { z } from 'zod'

const id = z.uuidv4().toLowerCase()
const text = limit => z.string().trim().min(1).max(limit)
export const listener = z.strictObject({ timeoutSeconds: z.int().min(1).max(45).default(45) })
const prompt = z.strictObject({ id, question: text(1200), context: text(3000).optional() })
export const response = z.strictObject({ id, answer: text(4000) })

function error(code) { return Object.assign(new Error(code), { code }) }
function parse(schema, args) {
  const result = schema.safeParse(args)
  if (!result.success) throw error('invalid')
  return result.data
}

// One instance per MCP transport. A wait authorizes exactly one delivery.
// Only opaque IDs survive a turn. Never evict one and accept a late reply.
export function createAgentBridge(host) {
  const used = new Set()
  let slot, closed = false

  function check(signal) {
    if (closed || signal?.aborted) throw error('unavailable')
    if (signal !== undefined && !(signal instanceof AbortSignal)) throw error('invalid')
    // Enforce deadlines even if a busy event loop delayed the timer.
    if (slot && Date.now() >= slot.deadline) slot.expire()
  }

  function pending(requestId, ms, signal) {
    return new Promise((resolve, reject) => {
      const abort = () => finish()
      const expire = () => finish(requestId ? undefined : { state: 'timeout' })
      const timer = setTimeout(expire, ms)
      slot = { requestId, finish, expire, deadline: Date.now() + ms }
      signal?.addEventListener('abort', abort, { once: true })
      function finish(value) {
        if (slot?.finish !== finish) return
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        slot = undefined
        if (value) resolve(value)
        else reject(error('unavailable'))
      }
    })
  }

  return {
    status() {
      check()
      return { mode: 'harness', host, state: !slot ? 'idle' : slot.requestId ? 'answering' : 'listening' }
    },
    async wait(args = {}, signal) {
      check(signal)
      const { timeoutSeconds } = parse(listener, args)
      if (slot) throw error('busy')
      if (used.size >= 4096) throw error('unavailable')
      return pending(null, timeoutSeconds * 1000, signal)
    },
    async ask(args, signal) {
      check(signal)
      const request = parse(prompt, args)
      if (used.has(request.id)) throw error('conflict')
      if (!slot) throw error('unavailable')
      if (slot.requestId) throw error('busy')
      used.add(request.id)
      slot.finish({ state: 'request', ...request })
      return pending(request.id, 120000, signal)
    },
    reply(args) {
      check()
      const { id, answer } = parse(response, args)
      if (slot?.requestId !== id) throw error('conflict')
      slot.finish({ answer })
      return { accepted: true }
    },
    close() {
      closed = true
      slot?.finish()
      used.clear()
    },
  }
}
