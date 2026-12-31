import { createWorksheetJobs } from './worksheet-review.js'
import { createRouteJobs } from './route-jobs.js'
import { createResearchJobs } from './research-jobs.js'
import { readerLibrary } from './library-search.js'
import { createLearningJobs } from './learning-generator.js'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { readdirSync } from 'node:fs'
import { parseJson } from './parse-json.js'
import { publicError } from './service.js'
import { addPdfAssets } from './pdf-assets.js'
import { readerChat } from './adapters/reader-chat.js'
import { addPracticeAssets, resolvePracticeImports } from './practice-assets.js'

const assets = new Map(['/index.html', '/app.js', '/route.js', '/research.js', '/library.js', '/library-compare.js', '/library.css', '/style.css', '/graph.js', '/graph.css', '/graph-library.js',
  '/worksheet.js', '/learning.js', '/learning-style.js', '/learning-launch.js', '/learning.css', '/src/core/parse-json.js',
  '/quiz.js', '/quiz.css', '/coach.js', '/coach.css', '/catalog.js', '/outline.js', '/outline.css', '/src/core/projection.js',
  '/experiment.js', '/experiment.css', '/src/core/path.js', '/src/core/validation.js',
  '/src/core/experiment-trace.js', '/src/core/experiment-trial.js', '/experiment-view.js', '/experiment-api.js',
  '/campus.js', '/campus.css', '/reflection.js', '/reflection.css', '/unit-guide.js', '/reader-chat.js',
  '/campus-api.js', '/campus-model.js', '/campus-ui.js', '/campus-import.js', '/campus-reader.js',
  '/records.js', '/records.css',
  '/personal.js', '/workspace.js', '/workspace.css', '/document.js', '/document.css', '/btw.css', '/src/core/retrieval.js', '/src/core/source-range.js',
  '/interactive.js', '/interactive.css', '/studio.js', '/interactive-worker.js', '/src/core/interactive.js', '/src/core/ui-schema.js',
  '/quick-import.js', '/checkpoint.js', '/slides.js',
  '/transfer.js', '/recall.js', '/recall.css',
  '/review.js', '/review.css',
  '/debug.js', '/debug.css', '/src/core/debug.js',
  '/practice.js', '/practice.css', '/practice-worker.js', '/src/core/practice-math.js', '/src/core/practice-code.js',
  '/src/core/practice-runner.js',
  '/outcomes.js', '/outcomes.css',
  '/memory.js', '/memory-basis.js', '/memory-editor.js', '/memory.css', '/percent.js',
  '/daily.js', '/daily.css',
  '/materials.js', '/materials.css',
  '/model.js', '/model.css', '/src/core/model.js',
  '/src/parse-json.js'].map(name => [name, new URL((name.startsWith('/src/') ? '..' : '../web') + name, import.meta.url)]))
assets.set('/', assets.get('/index.html'))
// Resolve only browser entry points and bundled fonts, never client-supplied paths.
const katex = new URL(import.meta.resolve('katex'))
assets.set('/marked.esm.js', new URL(import.meta.resolve('marked')))
assets.set('/katex.mjs', katex)
assets.set('/katex.min.css', new URL('katex.min.css', katex))
for (const name of readdirSync(new URL('fonts/', katex))) {
  if (/^KaTeX_[A-Za-z0-9-]+\.(?:woff2?|ttf)$/.test(name)) {
    assets.set('/fonts/' + name, new URL('fonts/' + name, katex))
  }
}
addPdfAssets(assets)
addPracticeAssets(assets)
const workerPolicy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'none'; connect-src 'none'; frame-ancestors 'none'"
const routes = new Map([
  'records_preview', 'records_export', 'records_clear',
  'route_open', 'route_save', 'route_start', 'route_status', 'route_cancel',
  'exam_practice', 'exam_list', 'exam_save', 'exam_remove',
  'research_plan', 'research_collect', 'research_start', 'research_status', 'research_cancel',
  'library_list', 'library_open', 'library_compare', 'library_link', 'library_save', 'library_search',
  'learning_sync', 'learning_flow', 'learning_style', 'learning_style_save', 'learning_generate', 'learning_status', 'learning_cancel',
  'worksheet_review', 'worksheet_status', 'worksheet_cancel',
  'bridge_status', 'bridge_ask',
  'reader_chat', 'reader_chat_status',
  'workspace_get', 'workspace_file', 'workspace_add', 'workspace_note', 'workspace_thread', 'workspace_remove',
  'reasoning_topics', 'reasoning_list', 'reasoning_submit', 'reasoning_review',
  'learner_profile', 'curriculum_evaluation',
  'site_fetch', 'curriculum_suggest', 'curriculum_link', 'curriculum_map',
  'curriculum_draft', 'curriculum_preview', 'curriculum_apply', 'curriculum_open', 'curriculum_unit', 'curriculum_update',
  'material_preview', 'material_apply', 'transfer_plan', 'outcomes', 'teaching_insights', 'item_rate', 'topic_history', 'topic_memory', 'daily_plan',
  'list', 'dashboard', 'review_queue', 'open', 'start', 'context', 'signal', 'graph_get', 'graph_save',
  'quiz_topic', 'quiz_topic_save', 'quiz_list', 'quiz_open', 'quiz_hint', 'quiz_submit', 'experiment_list', 'experiment_open', 'experiment_save', 'experiment_observe',
].map(name => ['/api/' + name, name]))
const policy = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"

async function input(req, command) {
  const limit = command === 'exam_save' ? 4 * 1024 * 1024
    : ['library_save', 'curriculum_draft', 'curriculum_preview', 'curriculum_apply', 'workspace_add'].includes(command) ? 16 * 1024 * 1024
    : ['workspace_note', 'worksheet_review'].includes(command) ? 256 * 1024
    : command.startsWith('material_') ? 2 * 1024 * 1024
    : ['experiment_save', 'graph_save', 'route_save'].includes(command) ? 1024 * 1024 : 65536
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) {
      req.resume()
      throw new Error()
    }
    chunks.push(chunk)
  }
  return parseJson(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks)))
}

// A new capability per listener. A URL fragment never enters HTTP access logs.
export async function startWorkspace(run, options) {
  const route = createRouteJobs(run, options?.generateRoute)
  const research = createResearchJobs(run, options?.research)
  const learning = createLearningJobs(run, options?.generateLearning)
  const sheets = createWorksheetJobs(run, options?.reviewWorksheet)
  const tutor = readerChat(run, options)
  const token = randomBytes(32).toString('hex')
  let host
  const server = createServer({ requestTimeout: 15000 }, async (req, res) => {
    res.setHeader('Content-Security-Policy', ['/practice-worker.js', '/interactive-worker.js'].includes(req.url) ? workerPolicy : policy)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const json = (status, value) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    const denied = () => json(403, { error: 'forbidden' })
    if (!host || req.headers.host !== host) return denied()
    try {
      const file = options?.demo && req.url === '/cs336.js' ? new URL('../web/cs336.js', import.meta.url) : assets.get(req.url)
      if (req.method === 'GET' && file) {
        if (req.url.startsWith('/fonts/')) {
          const type = 'font/' + req.url.split('.').at(-1)
          const data = await readFile(file)
          return res.writeHead(200, { 'Content-Type': type }).end(data)
        }
        const type = /\.m?js$/.test(file.pathname) ? 'text/javascript' :
          file.pathname.endsWith('.css') ? 'text/css' : 'text/html'
        const data = await readFile(file)
        const body = options?.demo && file === assets.get('/index.html')
          ? data.toString('utf8').replace('<body>', '<body data-demo>')
          : req.url.startsWith('/quickjs/core/') ? resolvePracticeImports(data) : data
        return res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' }).end(body)
      }
      const command = routes.get(req.url)
      if (req.method !== 'POST' || !command) return json(404, { error: 'not_found' })
      if (req.headers.origin !== 'http://' + host || req.headers['x-teacher'] !== token ||
        !/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type'])) return denied()
      let body
      try { body = await input(req, command) } catch { return json(400, { error: 'invalid' }) }
      if (options?.demo && (command.startsWith('records_') || command.startsWith('exam_'))) return denied()
      if (command === 'curriculum_update' && Object.hasOwn(body ?? {}, 'completed')) return denied()
      if (command.startsWith('route_')) {
        if (options?.demo) return denied()
        if (command === 'route_open' || command === 'route_save') return json(200, await run(command, body))
        return json(200, route.handle(command, body))
      }
      if (['research_start', 'research_status', 'research_cancel'].includes(command)) {
        if (options?.demo) return denied()
        return json(200, research.handle(command, body))
      }
      if (command.startsWith('library_')) return json(200, await readerLibrary(run, command, body))
      if (command === 'learning_sync') return json(200, { revision: options?.hostRevision?.() ?? null })
      if (command === 'learning_flow') {
        if (options?.demo) return denied()
        const { courseId, goal, workflow, resume, memory, guide, route: saved, recommendation } = await run('learning_plan', body)
        const activity = guide?.checkpointRevision ? {
          sessionId: guide.sheetSessionId, graphNodes: guide.graphNodes, diagnosis: guide.teaching.diagnosis, revision: guide.checkpointRevision,
          turns: guide.pace?.turns ?? 0, sources: guide.sources, quizSets: guide.quizSets, submittedSets: guide.submittedSets,
        } : undefined
        return json(200, { courseId, goal, workflow, resume, memory, activity, routeSize: saved?.units.length,
          selectionReason: recommendation?.selectionReason })
      }
      if (['learning_generate', 'learning_status', 'learning_cancel'].includes(command)) {
        if (options?.demo) return denied()
        return json(200, learning.handle(command, body))
      }
      if (command.startsWith('worksheet_')) {
        if (options?.demo) return denied()
        return json(200, sheets.handle(command, body))
      }
      if (command === 'bridge_status') {
        return json(200, options?.bridge?.status() ?? { mode: 'local', host: '', state: 'idle' })
      }
      if (command === 'bridge_ask') {
        if (!options?.bridge) return json(503, { error: 'unavailable' })
        const abort = new AbortController()
        res.once('close', () => abort.abort())
        return json(200, await options.bridge.ask(body, abort.signal))
      }
      if (command === 'reader_chat_status') return json(200, tutor.status())
      if (command === 'reader_chat') {
        const abort = new AbortController()
        res.once('close', () => abort.abort())
        return json(200, await tutor.reply(body, abort.signal))
      }
      return json(200, await run(command, body))
    } catch (error) {
      const result = publicError(error)
      return json(({ conflict: 409, busy: 409, invalid: 400, illegal: 400,
        capacity: 507, not_found: 404 })[result.error] ?? 503, result)
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  host = '127.0.0.1:' + server.address().port
  return {
    url: 'http://' + host + '/#' + token,
    close() {
      route.close()
      research.close()
      learning.close()
      sheets.close()
      server.close()
      server.closeAllConnections()
    },
  }
}
