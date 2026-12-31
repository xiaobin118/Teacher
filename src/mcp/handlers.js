import { installCourse } from '../course-install.js'
import { previewUI } from '../interactive-preview.js'
import { compileTextbook } from '../core/textbook.js'
import { hash } from '../shared/contracts.js'
import { toolView } from './views.js'

export function createHandler(run, workspace, readMaterial) {
  return async function invoke({ name, command }, args, signal, report) {
    if (command) {
      const result = await run(command, name === 'curriculum_open' ? { page: 1, ...args } : args)
      return toolView(name, result, args)
    }
    switch (name) {
      case 'start': {
        try {
          return await installCourse(run, args, { signal, read: readMaterial, progress(state) {
            workspace.installation(state)
            report?.(state)
          } })
        } catch (error) {
          workspace.installation(undefined)
          throw error
        }
      }
      case 'import': return importMaterial(run, args)
      case 'bridge_wait': return workspace.currentBridge().wait(args, signal)
      case 'bridge_reply': return workspace.currentBridge().reply(args)
      case 'ui_save': return saveInteractive(run, workspace, args)
      case 'workspace':
      case 'home': {
        const overview = name === 'home' ? await homeOverview(run) : {}
        const { url } = await workspace.open()
        return { url, ...overview, ...(args.openBrowser && { browser: await workspace.show() }) }
      }
      default: throw new Error('Unknown MCP tool')
    }
  }
}

async function saveInteractive(run, workspace, { title, source, courseId }) {
  await previewUI(source)
  const { url } = await workspace.open()
  const session = courseId ? await run('open', { courseId }) :
    await run('start', { courseId: 'course-' + crypto.randomUUID(), goal: title })
  const owner = { courseId: session.courseId, sessionId: session.sessionId }
  const { revision } = await run('workspace_get', owner)
  const result = await run('workspace_ui', { ...owner, revision, title, source })
  return { ...result, courseId: session.courseId, url: url + '/ui/' + session.courseId + '/' + result.fileId }
}

async function importMaterial(run, { courseId, title, content, kind = 'lecture' }) {
  const created = courseId === undefined
  if (created) {
    // Avoid creating a course for an empty outline (e.g. just a contents marker).
    if (!compileTextbook(content, title).units.length) throw Object.assign(new Error('invalid'), { code: 'invalid' })
    courseId = 'course-' + crypto.randomUUID()
  }
  const { sessionId } = created ? await run('start', { courseId, goal: title }) : await run('open', { courseId })
  const owner = { courseId, sessionId }
  if (!created) {
    const current = await run('curriculum_open', { ...owner, page: 1 }).catch(error => {
      if (error.code !== 'not_found') throw error
    })
    if (current) {
      if (current.digest === hash(content.replace(/\r\n?|\u2028|\u2029/g, '\n'))) {
        return { courseId, created, source: 'curriculum', added: false, units: current.total }
      }
      const { revision } = await run('workspace_get', owner)
      const saved = await run('workspace_add', { ...owner, revision, kind, title, content })
      return { courseId, created, source: 'workspace', added: saved.revision !== revision }
    }
  }
  const edition = { ...owner, kind: 'textbook', title, content }
  const { token } = await run('curriculum_preview', edition)
  const saved = await run('curriculum_apply', { ...edition, token, reviewed: true })
  return { courseId, created, source: 'curriculum', added: true, units: saved.units.length }
}

async function homeOverview(run) {
  const dashboard = await run('dashboard', {})
  const { items } = await run('review_queue', {})
  const courses = dashboard.toSorted((a, b) => b.updatedAt - a.updatedAt)
    .map(({ courseId, goal, status }) => ({ courseId, goal, status }))
  const review = { due: 0, refresh: 0, pending: 0, scheduled: 0 }
  for (const { status } of items) {
    if (['assisted', 'retry', 'unverified'].includes(status)) review.pending++
    else if (Object.hasOwn(review, status)) review[status]++
  }
  return { courses, review }
}
