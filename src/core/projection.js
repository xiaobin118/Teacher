// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT

import { planPath } from './path.js'

// A foundation describes the graph below the start. It makes no claim about mastery.
export function projectGraph(nodes, goalId, startId = null) {
  const plan = planPath(nodes, goalId, startId)
  const parents = new Set()
  const children = new Set()
  // Inspect every declaration, including conflicting links and downstream nodes
  // outside the goal's study order. Only the planner decides which routes are safe.
  for (const node of nodes) {
    if (!Object.hasOwn(node, 'prerequisites')) continue
    if (node.id === goalId) {
      for (const id of node.prerequisites) parents.add(id)
    }
    if (node.prerequisites.includes(goalId)) children.add(node.id)
  }

  let foundation = []
  let additional = []
  if (plan.path.length) {
    // A safe route guarantees the start's closure is safe and ends with the start.
    foundation = planPath(nodes, startId).order.slice(0, -1)
    const covered = new Set([...foundation, ...plan.path])
    additional = plan.order.filter(id => !covered.has(id))
  }
  return { ...plan, additional, foundation, parents: [...parents].sort(), children: [...children].sort() }
}
