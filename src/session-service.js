import { z } from 'zod'
import { courseId, sessionId as id, fail } from './shared/contracts.js'
import { teachingCommands, runTeaching } from './teaching.js'
import * as core from './core/index.js'

const strict = shape => z.strictObject(shape, { error: 'invalid' })
const language = z.enum(['zh', 'en']).optional()
const version = { courseId, sessionId: id, revision: z.number().int().positive(), language }
const actions = ['ask', 'explain', 'example', 'counterexample', 'selfExplain', 'hint',
  'verify', 'skip', 'summarize', 'pause', 'resume', 'prerequisite', 'respond', 'finish', 'cancel']

export const sessionCommands = {
  list: strict({}),
  dashboard: strict({}),
  open: strict({ courseId, language }),
  start: strict({ courseId, goal: z.string().trim().min(1).max(240),
    topics: z.array(id).max(3).optional(), language }),
  step: strict({ ...version, action: z.enum(actions), knowledgeId: id.optional() }),
  path: strict({ nodes: z.array(strict({ id, label: z.string().max(100).optional(),
    prerequisites: z.array(id).max(20).optional() })).max(200), goalId: id, startId: id.optional() }),
  // This command is available to the learner in the local CLI only.
  archive: strict({ courseId, sessionId: id, revision: version.revision }),
  review: strict({ ...version, decision: z.enum(['confirm', 'correct', 'reject']),
    rubric: z.unknown().optional() }),
}

function present(session, language) {
  const { courseId, sessionId, revision, status, goal, currentStep, prerequisiteId, topicKnowledgeIds } = session
  const next = core.tutorialNext(session)
  return { courseId, sessionId, revision, status, goal, step: currentStep,
    next: next === 'review' ? null : next,
    topics: prerequisiteId ? [prerequisiteId] : topicKnowledgeIds,
    prompt: status === 'active' ? core.tutorialLesson(session, language === 'en') : null,
    actions: core.tutorialActions(session).filter(type => type !== 'review'),
    ...(currentStep === 'respond' && status === 'active' ? {
      review: 'learner-only CLI', localPrompt: core.tutorialResponsePrompt(session, language === 'en'),
    } : {}) }
}

export async function runSession({ store, now, newId }, command, args) {
  if (command === 'archive') {
    if (!store.archive) fail('unsupported')
    return store.archive(args.courseId, args.sessionId, args.revision)
  }
  if (command === 'list') return store.list()
  if (command === 'dashboard') {
    if (!store.dashboard) fail('unsupported')
    return store.dashboard()
  }
  if (command === 'path') return core.planPath(args.nodes, args.goalId, args.startId)
  const previous = (await store.read(args.courseId))?.session ?? null
  if (Object.hasOwn(teachingCommands, command)) {
    if (!store.readResource) fail('unsupported')
    if (!previous) fail('not_found')
    return runTeaching(store, command, args, present(previous, args.language), now)
  }
  let transition
  if (command === 'start') {
    if (previous) fail('conflict')
    transition = core.startTutorial({ courseId: args.courseId, sessionId: newId(), goal: args.goal,
      topicKnowledgeIds: args.topics ?? [], materialRefs: [] }, now())
  } else {
    if (!previous) fail('not_found')
    if (command === 'open') return present(previous, args.language)
    if (previous.sessionId !== args.sessionId || previous.revision !== args.revision) fail('conflict')
    const { courseId, sessionId, language, action, ...fields } = args
    transition = core.advanceTutorial(previous, { ...fields, type: command === 'review' ? 'review' : action }, now())
  }
  if (!transition.ok) fail(transition.error)
  const saved = await store.commit(previous, transition)
  const output = present(saved.session, args.language)
  if (saved.degraded) output.degraded = true
  return output
}
