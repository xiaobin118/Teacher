// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT
// Adapted from knowledge-graph.js and knowledge-path.js at 8ffaa7d.

import { HISTORY_STABLE_ID_PATTERN } from './validation.js'

const validId = id => typeof id === 'string' && HISTORY_STABLE_ID_PATTERN.test(id)

function invalid() {
  throw Object.assign(new TypeError('Invalid knowledge graph or endpoint'), { code: 'invalid' })
}

// Each course may supply missing metadata. An explicit empty set differs
// from an omitted set. Keep referenced IDs so missing declarations are diagnosable.
function mergeDeclarations(nodes) {
  if (!Array.isArray(nodes) || nodes.length > 200) invalid()
  const index = new Map()
  function node(id) {
    if (!index.has(id)) index.set(id, {
      id, defined: false, labels: new Set(), signatures: new Set(),
      prerequisites: new Set(), dependents: [],
    })
    return index.get(id)
  }

  for (const entry of nodes) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !Object.hasOwn(entry, 'id')
      || !validId(entry.id) || Object.keys(entry).some(key => !['id', 'label', 'prerequisites'].includes(key))) invalid()
    const current = node(entry.id)
    current.defined = true
    if (Object.hasOwn(entry, 'label')) {
      const { label } = entry
      if (typeof label !== 'string' || !label.trim() || label.length > 100
        || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]|<\/?[a-z!][^>]*>/i.test(label)) invalid()
      current.labels.add(label.trim())
    }
    if (!Object.hasOwn(entry, 'prerequisites')) continue
    const ids = entry.prerequisites
    if (!Array.isArray(ids) || ids.length > 20 || ![...ids].every(validId)) invalid()
    // Stable IDs contain only ASCII, so default sort matches code point order.
    const parents = [...new Set(ids)].sort()
    current.signatures.add(JSON.stringify(parents))
    for (const parent of parents) {
      current.prerequisites.add(parent)
      node(parent)
    }
  }
  for (const current of index.values()) {
    current.blocked = !current.defined || current.labels.size > 1 || current.signatures.size > 1
    current.parents = [...current.prerequisites].sort()
  }
  return index
}

// Iterative Kosaraju traversal marks only actual cycle members. A downstream
// node with an unsafe prerequisite is not itself a cycle. No recursion even
// when many small decks form one very long dependency chain.
function knowledgeGraphPostorder(nodes) {
  const visited = new Set()
  const order = []
  for (const start of nodes.values()) {
    if (visited.has(start)) continue
    const stack = [{ current: start, index: 0 }]
    visited.add(start)
    while (stack.length) {
      const frame = stack[stack.length - 1]
      const parents = frame.current.parents
      if (frame.index === parents.length) {
        order.push(frame.current)
        stack.pop()
        continue
      }
      const parent = nodes.get(parents[frame.index++])
      if (!visited.has(parent)) {
        visited.add(parent)
        stack.push({ current: parent, index: 0 })
      }
    }
  }
  visited.clear()
  for (let i = order.length - 1; i >= 0; i--) {
    const start = order[i]
    if (visited.has(start)) continue
    const component = [start]
    visited.add(start)
    for (let cursor = 0; cursor < component.length; cursor++) {
      for (const id of component[cursor].dependents) {
        const next = nodes.get(id)
        if (visited.has(next)) continue
        visited.add(next)
        component.push(next)
      }
    }
    if (component.length > 1 || start.prerequisites.has(start.id)) {
      for (const member of component) member.blocked = true
    }
  }
  return order
}

// A shortest chain explains how the starting point leads to the goal.
// The study order also includes foundations on every other required branch.
export function planPath(nodes, goalId, startId = null) {
  if (!validId(goalId) || (startId !== null && !validId(startId))) invalid()
  const index = mergeDeclarations(nodes)
  if (!index.has(goalId) || (startId != null && !index.has(startId))) {
    return { status: 'unknown', path: [], order: [], blocked: [] }
  }

  // Traverse only ancestors of this goal. Unrelated conflicts cannot block it.
  const reachable = new Map()
  const queue = []
  function discover(id, distance) {
    if (!reachable.has(id)) {
      const node = index.get(id)
      node.distance = distance
      node.next = null
      reachable.set(id, node)
      queue.push(node)
    }
    return reachable.get(id)
  }
  discover(goalId, 0)
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]
    for (const from of current.parents) {
      const parent = discover(from, current.distance + 1)
      parent.dependents.push(current.id)
      // Break equal-distance ties at the next step from the start, even
      // when the reverse search happened to find another route first.
      if (parent.distance === current.distance + 1
        && (!parent.next || current.id < parent.next.id)) {
        parent.next = current
      }
    }
  }

  const ordered = knowledgeGraphPostorder(reachable)
  const blocked = ordered.filter(node => node.blocked)
    .map(node => node.id).sort()
  if (blocked.length) return { status: 'unsafe', path: [], order: [], blocked }

  const order = ordered.map(node => node.id)
  if (startId == null) return { status: 'ok', path: [], order, blocked }
  if (!reachable.has(startId)) return { status: 'unreachable', path: [], order, blocked }

  const path = []
  for (let node = reachable.get(startId); node; node = node.next) path.push(node.id)
  return { status: 'ok', path, order, blocked }
}
