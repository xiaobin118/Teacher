// Open responses are discussed in the host. Only short concepts and the last
// review survive. No answer text or inferred scores enter quiz evidence.
const key = text => text.normalize('NFKC').toLowerCase()

export function reviewSheet(previous, results) {
  if (!results) return previous?.diagnosis
  const items = previous.worksheet.map(({ skill }, i) => ({ skill, result: results[i] }))
  const pending = new Map((previous.diagnosis?.retest ?? []).map(skill => [key(skill), skill]))
  // A new independent solution can retire a prior gap. If a skill occurs
  // twice, a partial or assisted attempt in the same round takes precedence.
  for (const { skill, result } of items) {
    if (result === 'independent') pending.delete(key(skill))
  }
  const current = new Map()
  for (const { skill, result } of items) {
    if (['gap', 'partial', 'assisted'].includes(result)) current.set(key(skill), skill)
  }
  return { items, retest: [...new Map([...current, ...pending]).values()].slice(0, 8) }
}

export function examGoal(goal) {
  return /备考|考试|复习|期末|期中|考研|\b(exams?|finals?|midterms?)\b/i.test(goal)
}

// Exam sheets assess different reasoning operations. The independent
// multiple-choice deck has its own size and may be disabled separately.
const demands = {
  contrast: 'Distinguish two plausible models using a concrete counterexample.',
  trace: 'Trace a sequence of interacting changes. Request intermediate states and the invariant.',
  boundary: 'Derive an exact limit and test cases on both sides. Give no formula.',
  chain: 'Solve a multi-stage unseen case requiring at least two concepts and justify the intermediate decisions.',
  perturb: 'Change an assumption in the preceding case and ask what changes, what stays invariant and why.',
  cost: 'Quantify a resource cost or weigh evidence under a second constraint. Require a check on the result.',
  design: 'Defend a design choice against a viable alternative and find a condition that reverses it.',
}

export function examOutline(style, diagnosis) {
  if (!style.auto || !style.questions) return []
  const prior = diagnosis?.retest.slice(0, 3) ?? []
  const roles = style.pace === 'slow' ? ['contrast', 'boundary', 'chain', 'perturb', 'design'] : Object.keys(demands)
  const fresh = roles.slice(Math.max(0, prior.length + roles.length - 9))
  return [
    ...prior.map(skill => ({ role: 'retest', skill, demand: 'Probe this exact skill independently with different data and a new context.' })),
    ...fresh.map(role => ({ role, demand: demands[role] })),
  ]
}

export function teachingPlan({ style, workflow, goal }, checkpoint, repeated) {
  const { diagnosis, pace, worksheet } = checkpoint ?? {}
  const retest = diagnosis?.retest ?? []
  const exam = examGoal(goal)
  const enabled = style.auto && style.questions > 0
  const active = workflow.reason === 'checkpoint' && !!worksheet
  const outline = exam && enabled && !active ? examOutline(style, diagnosis) : []
  let mode = 'apply'
  if (active) mode = 'await_response'
  else if (workflow.stage === 'review') mode = 'review'
  else if (pace?.feedback === 'advance') mode = 'next_topic'
  else if (pace?.feedback === 'needs_help') mode = 'scaffold'
  else if (pace?.feedback === 'practice') mode = 'transfer'
  else if (repeated) mode = 'next_topic'
  else if (retest.length) mode = 'repair'
  else if (diagnosis?.items.some(item => item.result === 'independent')) mode = 'transfer'
  else if (exam) mode = 'diagnose'
  return {
    mode, ...(diagnosis && { diagnosis }),
    ...(enabled && !active && {
      suggestedItems: outline.length || style.questions, ...(outline.length && { outline }),
      tasks: [
        ...(retest.length ? ['retest_in_new_context'] : []),
        'apply', 'justify', 'change_conditions',
      ],
    }),
  }
}
