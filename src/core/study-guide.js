import { teachingPlan } from './diagnostic.js'

// A full plan tells the host which parts of the learning loop are connected.
// No extra reads, transcripts, inferred grades or changes to the compact plan.
export function studyGuide({ plan, route, quizzes, nodes, topics, checkpoint, checkpointRevision }) {
  const sources = plan.resume.sources.filter(row => row.available).length
  const submitted = quizzes.filter(row => row.attempts > 0).length
  const known = new Set(nodes.map(node => node.id))
  const unmapped = [...topics].filter(topic => !known.has(topic))
  const { pace, point } = checkpoint ?? {}
  const repeated = pace?.onPoint >= 2 && pace.feedback !== 'practice' && pace.feedback !== 'needs_help'
  const active = route.units.findIndex(unit => unit.id === route.activeUnitId)
  const next = active >= 0 || !checkpoint ? route.units[active + 1] : undefined
  const checks = []
  if (!sources) checks.push('check_course_materials')
  if (sources && !route.revision) checks.push('plan_route')
  if (!nodes.length || unmapped.length) checks.push('check_graph')
  if (plan.style.auto && plan.style.questions && !quizzes.length) checks.push('prepare_practice')
  if (quizzes.length && !submitted) checks.push('await_learner_submission')
  return {
    teaching: teachingPlan(plan, checkpoint, repeated),
    checkpointRevision, ...(point && { point }), ...(pace && { pace }),
    direction: repeated ? 'offer_next' : 'follow_learner',
    ...(next && { nextUnitId: next.id }),
    sources, routeUnits: route.units.length, graphNodes: nodes.length,
    unmappedTopics: unmapped.slice(0, 8), quizSets: quizzes.length, submittedSets: submitted, checks,
  }
}
