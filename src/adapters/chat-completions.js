import { parseJson } from '../parse-json.js'
import { fail } from '../shared/contracts.js'

async function readMessage(response) {
  if (!response.ok || response.redirected || !response.body) {
    await response.body?.cancel()
    fail('unavailable')
  }
  const chunks = []
  let remaining = 65536
  for await (const chunk of response.body) {
    remaining -= chunk.length
    if (remaining < 0) fail('capacity')
    chunks.push(chunk)
  }
  const payload = parseJson(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks)))
  return payload?.choices?.[0]?.message?.content
}

// The provider is always chosen by the host, never by browser or MCP input.
export function provider(env, allowLoopback = false) {
  const { TEACHER_API_URL: url, TEACHER_API_KEY: key, TEACHER_API_MODEL: model } = env
  if (!/^https?:\/\/[^/]/i.test(url) || /[\s\\#]/.test(url) || !URL.canParse(url)) fail('invalid')
  const endpoint = new URL(url)
  const local = allowLoopback && ['127.0.0.1', '[::1]'].includes(endpoint.hostname)
  if (!local && (endpoint.protocol !== 'https:' || !key?.trim())) fail('invalid')
  if (endpoint.username || endpoint.password || !model?.trim()) fail('invalid')
  return { url, key, model, host: endpoint.host }
}

export async function complete({ url, key, model }, messages, fetch, signal) {
  try {
    const headers = { 'Content-Type': 'application/json' }
    if (key?.trim()) headers.Authorization = 'Bearer ' + key
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal, headers,
      body: JSON.stringify({ model, messages }),
    })
    return await readMessage(response)
  } catch {
    // Never relay provider errors, credentials or response bodies.
    fail('unavailable')
  }
}
