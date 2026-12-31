// A workflow is a projection, never a tutorial transition or a grade.
export function workflowFor(plan, checkpoint) {
  const { recommendation, daily = [], study } = plan
  const { action, reason, target, quizId, fileId } = recommendation
  const next = stage => ({ stage, reason, ...(target && { target }) })
  if (['start', 'clarify', 'resume'].includes(action)) return next(action)
  if (checkpoint) {
    const { lesson, quizId, fileId, worksheet } = checkpoint
    return { stage: quizId ? 'practice' : fileId ? 'interactive' : 'lesson', reason: 'checkpoint',
      lesson, ...(worksheet && { worksheet }), ...(quizId && { quizId }), ...(fileId && { fileId }) }
  }
  if (action === 'discuss') return next('discuss')
  // A fresh deck for an outstanding review takes precedence over the old miss.
  if (quizId) return { ...next('practice'), quizId }
  if (fileId) return { ...next('interactive'), fileId }
  const review = daily.find(row => row.topic === (target ?? study?.topic)) ?? daily[0]
  if (review && reason !== 'requested') {
    return { stage: 'review', reason: review.kind, target: review.topic }
  }
  if (action === 'quiz') return next('practice')
  if (action === 'interactive' || action === 'experiment') return next('interactive')
  return next('lesson')
}
