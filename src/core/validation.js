// Copyright (c) 2026 karliar (xiaobin118)
// SPDX-License-Identifier: MIT

// Shared JSON and event checks extracted from history.js and learning-core.js.
export const HISTORY_STABLE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,79}$/
const LEARNING_EVENT_SCHEMA_VERSION = 1
const LEARNING_EVENT_ID_MAX = 128
export const LEARNING_CORE_CONTROL_CHARS = /[\u0000-\u001f\u007f]/

/** Own-property read; prototype-pollution-esque keys are never consulted. */
function historyOwn(value, key) {
  return value !== null && typeof value === 'object'
    && Object.prototype.hasOwnProperty.call(value, key)
}

function historyObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
}

/** True when `object` owns exactly the keys in `keys` (no missing, no extra). */
export function historyExactKeys(object, keys) {
  const source = historyObject(object)
  if (source === null) return false
  const actual = Object.keys(source)
  if (actual.length !== keys.length) return false
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) return false
  }
  return true
}

/** Semantic JSON equality (object key order is irrelevant). */
export function historyJsonEqual(left, right) {
  if (left === right) return true
  if (left === null || right === null) return false
  if (typeof left !== typeof right) return false
  if (typeof left !== 'object') return false
  const leftIsArray = Array.isArray(left)
  const rightIsArray = Array.isArray(right)
  if (leftIsArray !== rightIsArray) return false
  if (leftIsArray) {
    if (left.length !== right.length) return false
    for (let index = 0; index < left.length; index += 1) {
      if (!historyJsonEqual(left[index], right[index])) return false
    }
    return true
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  for (const key of leftKeys) {
    if (!historyOwn(right, key) || !historyJsonEqual(left[key], right[key])) return false
  }
  return true
}

/** Trimmed string, or '' for any non-string. */
function learningCoreString(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * A JSON value, as accepted by JSON.stringify: null, string, finite number,
 * boolean, or a plain object/array whose nested values are all JSON values.
 * Rejects cycles and non-plain objects (dates, maps, functions, undefined).
 */
function learningCoreIsJsonValue(value, ancestors) {
  if (value === null) return true
  const type = typeof value
  if (type === 'string' || type === 'boolean') return true
  if (type === 'number') return Number.isFinite(value)
  if (type !== 'object') return false
  if (ancestors.has(value)) return false
  ancestors.add(value)
  let valid = true
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      if (!learningCoreIsJsonValue(value[index], ancestors)) {
        valid = false
        break
      }
    }
  } else if (Object.prototype.toString.call(value) !== '[object Object]') {
    valid = false
  } else {
    const keys = Object.keys(value)
    for (let index = 0; index < keys.length; index += 1) {
      if (!learningCoreIsJsonValue(value[keys[index]], ancestors)) {
        valid = false
        break
      }
    }
  }
  ancestors.delete(value)
  return valid
}

/**
 * Validate only the generic envelope. No payload field is interpreted.
 *
 * v1 requires id (trimmed, 1..128), source/type (trimmed, nonempty, no control
 * characters), finite timestamp, string subject, an array of trimmed nonempty
 * string knowledgeIds, and an own JSON-value payload. Future envelope versions
 * (integer > 1) require only id, version, source, type and an own payload so
 * their extra fields and payloads can round-trip without this version
 * understanding them. The input object is never mutated and is returned as
 * `event`; unknown fields and payload values are preserved as-is.
 *
 * @param {*} raw candidate event
 * @returns {null|{kind:'v1'|'future', event:Object, id:string, source:string, type:string, schemaVersion:number}}
 */
export function validateLearningEnvelope(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const version = raw.schemaVersion
  if (!Number.isInteger(version) || version < 1) return null

  const id = learningCoreString(raw.id)
  if (id === '' || id.length > LEARNING_EVENT_ID_MAX) return null

  const source = learningCoreString(raw.source)
  const type = learningCoreString(raw.type)
  if (source === '' || LEARNING_CORE_CONTROL_CHARS.test(source)) return null
  if (type === '' || LEARNING_CORE_CONTROL_CHARS.test(type)) return null

  if (!historyOwn(raw, 'payload')) return null
  if (!learningCoreIsJsonValue(raw.payload, new Set())) return null

  if (version === LEARNING_EVENT_SCHEMA_VERSION) {
    if (!Number.isFinite(raw.timestamp)) return null
    if (typeof raw.subject !== 'string') return null
    if (!Array.isArray(raw.knowledgeIds)) return null
    for (let index = 0; index < raw.knowledgeIds.length; index += 1) {
      const knowledgeId = raw.knowledgeIds[index]
      if (typeof knowledgeId !== 'string' || knowledgeId.trim() === '') return null
    }
  }

  return {
    kind: version === LEARNING_EVENT_SCHEMA_VERSION ? 'v1' : 'future',
    event: raw,
    id,
    source,
    type,
    schemaVersion: version,
  }
}
