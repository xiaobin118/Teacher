import { BlockList, isIPv4, isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import { safeSiteUrl } from './site.js'
import { fail } from './shared/contracts.js'

const excluded = new BlockList()
for (const range of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3']) {
  const [address, prefix] = range.split('/')
  excluded.addSubnet(address, +prefix)
}
export const publicAddress = address => isIPv4(address) && !excluded.check(address)

export function siteTarget(input) {
  const safe = safeSiteUrl(input)
  if (!safe) fail('invalid')
  const url = new URL(safe)
  if (url.protocol !== 'https:' || url.port || !url.hostname.includes('.') ||
    url.hostname.startsWith('[') || isIP(url.hostname) || /(?:^|\.)(?:local|localhost|internal)\.?$/.test(url.hostname)) fail('invalid')
  return url
}

// One explicit static page. Pin the validated address, preserving hostname
// verification and SNI. No redirects, proxy, cookie jar or recursive requests.
export function pageRequest(input) {
  const url = siteTarget(input)
  const repo = url.hostname === 'github.com' && /^\/([\w.-]+\/[\w.-]+)\/?$/.exec(url.pathname)
  if (!repo) return { url, headers: { accept: 'text/html' } }
  const name = repo[1].replace(/\.git$/, '')
  if (!name.split('/').every(part => /^[\w-][\w.-]*$/.test(part))) fail('invalid')
  return { repo: name, url: new URL('https://api.github.com/repos/' + name + '/readme'),
    headers: { accept: 'application/vnd.github.raw+json', 'user-agent': 'Teacher-local' } }
}

export async function fetchPage(input) {
  const { url, repo, headers } = pageRequest(input)
  const signal = AbortSignal.timeout(15000)
  const { address } = await lookup(url.hostname, { family: 4 })
  if (!publicAddress(address)) fail('invalid')
  const response = await new Promise((resolve, reject) => {
    get(url, { agent: false, family: 4, signal, headers,
      lookup: (_, options, done) => options.all ? done(null, [{ address, family: 4 }]) : done(null, address, 4),
    }, resolve).on('error', reject)
  })
  const allowed = repo ? /^(?:application\/vnd\.github\.[\w.+-]*raw[\w.+-]*|text\/(?:plain|markdown))(?:;|$)/i : /^text\/html(?:;|$)/i
  if (response.statusCode !== 200 || !allowed.test(response.headers['content-type'] ?? '')) {
    response.destroy()
    fail('unsupported')
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of response) {
    bytes += chunk.length
    if (bytes > 12000000) fail('capacity')
    chunks.push(chunk)
  }
  const content = new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks))
  if (content.length > 3000000) fail('capacity')
  return repo ? { repo, content: content + '\n\n来源：https://github.com/' + repo } : { content }
}
