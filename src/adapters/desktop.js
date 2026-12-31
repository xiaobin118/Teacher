import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, opendirSync, openSync,
  readSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join, parse, resolve, sep } from 'node:path'
import {
  advanceTutorial, historyJsonEqual, tutorialCourseKey, validateTutorialReplay, validateTutorialSession,
  validateTutorialTransition,
} from '../core/index.js'
import { parseJson } from '../parse-json.js'

const MAX_COURSES = 32
const MAX_EVENTS = 512
const MAX_BYTES = 256 * 1024
const RESOURCE_BYTES = 1024 * 1024
// 128 decks × 4 KiB for 16 batches of per-question evidence and pending hints.
const hashedResource = /^(?:source|study|reasoning|workspace|checkpoint|body|research|route|ratings)-[a-f0-9]{64}$/
const resourceLimit = key => key === 'exam-bank' || /^(?:source|workspace|body)-/.test(key) ? 16 * RESOURCE_BYTES
  : RESOURCE_BYTES + (key === 'quizzes' ? 512 * 1024 : 0)
const resources = new Set(['graph', 'quizzes', 'experiments', 'coaching', 'learning-style', 'library', 'exam-bank'])

class StoreError extends Error {
  constructor(code) {
    super(`Teacher desktop store: ${code}`)
    this.code = code
  }
}

function fail(code) {
  throw new StoreError(code)
}

// Do not include host paths, malformed JSON excerpts or learner text in errors.
function guarded(operation, fallback = 'unavailable') {
  try {
    return operation()
  } catch (error) {
    if (error instanceof StoreError) throw error
    if (['ENOSPC', 'EDQUOT', 'EFBIG'].includes(error?.code)) fail('capacity')
    fail(fallback)
  }
}

// Check each component again on every operation, including after a store is opened.
function directoryReady(directory, create = false) {
  let path = parse(directory).root
  for (const name of directory.slice(path.length).split(sep).filter(Boolean)) {
    path = join(path, name)
    let stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) {
      if (!create) return false
      try {
        mkdirSync(path, { mode: 0o700 })
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
      stat = lstatSync(path)
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail('unavailable')
  }
  return true
}

function courseIds(directory) {
  const dir = opendirSync(directory)
  const ids = []
  try {
    for (let entry; (entry = dir.readSync());) {
      if (!entry.name.endsWith('.json')) continue
      const id = entry.name.slice(0, -5)
      if (!tutorialCourseKey(id)) fail('corrupt')
      ids.push(id)
      if (ids.length > MAX_COURSES) fail('capacity')
    }
  } finally {
    dir.closeSync()
  }
  return ids.sort()
}

function readDocument(file, limit, validate) {
  const pathStat = lstatSync(file, { throwIfNoEntry: false })
  if (!pathStat) return null
  if (!pathStat.isFile() || pathStat.nlink !== 1) fail('corrupt')
  let fd
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (error) {
    if (error.code === 'ENOENT') return null // The course was just archived.
    throw error
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink > 1) fail('corrupt')
    if (!stat.nlink || stat.dev !== pathStat.dev || stat.ino !== pathStat.ino) fail('busy')
    if (stat.size > limit) fail('capacity')
    // Bound the actual read even if another process grows the file after stat.
    const bytes = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset)
      if (!count) break
      offset += count
    }
    if (offset !== stat.size) fail('corrupt')
    return guarded(() => {
      const data = parseJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset)))
      return validate(data)
    }, 'corrupt')
  } finally {
    closeSync(fd)
  }
}

function readRecord(directory, courseId) {
  return readDocument(join(directory, courseId + '.json'), MAX_BYTES, data => {
    if (data?.schemaVersion !== 1 || Object.keys(data).length !== 3 ||
        data.session?.courseId !== courseId || !Array.isArray(data.events)) fail('corrupt')
    if (data.events.length > MAX_EVENTS) fail('capacity')
    if (!validateTutorialReplay(data.session, data.events)) fail('corrupt')
    return { session: data.session, events: data.events }
  })
}

function resourcePath(root, key) {
  if (typeof key !== 'string' || (!resources.has(key) && !hashedResource.test(key))) fail('invalid')
  return join(root, '.teacher-' + key + '.v1')
}

function readResourceFile(file, key) {
  return readDocument(file, resourceLimit(key), data => {
    if (data?.schemaVersion > 1) fail('unsupported')
    if (data?.schemaVersion !== 1 || data.key !== key || !Object.hasOwn(data, 'value') ||
        Object.keys(data).length !== 4 || !Number.isSafeInteger(data.revision) || data.revision < 1) fail('corrupt')
    return { revision: data.revision, value: data.value }
  })
}

function serialize(record) {
  return JSON.stringify({ schemaVersion: 1, ...record })
}

function canArchive(directory, { session, events }) {
  if (['completed', 'cancelled'].includes(session.status)) return true
  if (events.length >= MAX_EVENTS || courseIds(directory).length >= MAX_COURSES) return true
  // The last event may not fit even when the current file is below MAX_BYTES.
  // Check a legal close without changing the learner's state or writing it.
  const close = advanceTutorial(session, { type: 'cancel', revision: session.revision }, session.updatedAt)
  return close.ok && Buffer.byteLength(serialize({ session: close.session, events: [...events, close.event] })) > MAX_BYTES
}

function writeRecord(directory, record) {
  const content = serialize(record)
  if (Buffer.byteLength(content) > MAX_BYTES) fail('capacity')
  const target = join(directory, record.session.courseId + '.json')
  writeDocument(directory, target, content)
}

function writeDocument(directory, target, content) {
  const temporary = join(directory, '.' + randomUUID() + '.tmp')
  const fd = openSync(temporary, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, content)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, target)
  } catch (error) {
    unlinkSync(temporary)
    throw error
  }
}

// A directory-wide lock also serializes admissions at the course limit.
// Never steal an existing lock, even after a long pause or a crashed writer.
function locked(directory, write) {
  const lock = join(directory, '.teacher.lock')
  try {
    mkdirSync(lock, { mode: 0o700 })
  } catch (error) {
    if (error.code === 'EEXIST') fail('busy')
    throw error
  }
  try {
    return write()
  } finally {
    rmdirSync(lock)
  }
}

/** Use a dedicated, private local directory shared only by cooperating writers. */
export function createDesktopStore(directory) {
  if (typeof directory !== 'string' || !directory.trim() || directory.includes('\0')) fail('invalid')
  const root = resolve(directory)

  function read(courseId) {
    if (!tutorialCourseKey(courseId)) fail('invalid')
    return guarded(() => directoryReady(root) ? readRecord(root, courseId) : null)
  }

  function list(detailed = false) {
    return guarded(() => {
      if (!directoryReady(root)) return []
      const result = []
      for (const courseId of courseIds(root)) {
        const record = readRecord(root, courseId)
        if (!record) continue // An archive can race this read-only listing.
        const { revision, status } = record.session
        const row = { courseId, revision, status }
        if (detailed) {
          const { goal, updatedAt, currentStep, plannedObjectives } = record.session
          const seen = new Set(record.events.map(e => e.payload.step))
          Object.assign(row, { goal, updatedAt, step: currentStep,
            visited: plannedObjectives.filter(step => seen.has(step)) })
        }
        result.push(row)
      }
      return result
    })
  }

  function commit(previous, transition) {
    // Snapshot the input once so validation and serialization see the same values.
    const [before, next] = guarded(() => structuredClone([previous, transition]), 'invalid')
    if ((before !== null && !validateTutorialSession(before)) ||
        !validateTutorialTransition(before, next)) fail('invalid')
    const { session, event } = next
    return guarded(() => {
      directoryReady(root, true)
      return locked(root, () => {
        const current = readRecord(root, session.courseId)
        if (!historyJsonEqual(current?.session ?? null, before)) fail('conflict')
        if (!current) {
          const ids = courseIds(root)
          if (ids.length >= MAX_COURSES) fail('capacity')
          if (ids.some(id => readRecord(root, id).session.sessionId === session.sessionId)) fail('conflict')
        }
        const events = [...(current?.events ?? []), event]
        if (events.length > MAX_EVENTS) fail('capacity')
        const record = { session, events }
        writeRecord(root, record)
        return record
      })
    })
  }

  function archive(courseId, sessionId, revision) {
    if (!tutorialCourseKey(courseId) || typeof sessionId !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(sessionId)
      || !Number.isSafeInteger(revision) || revision < 1) fail('invalid')
    return guarded(() => {
      if (!directoryReady(root)) fail('conflict')
      return locked(root, () => {
        const record = readRecord(root, courseId)
        if (record?.session.sessionId !== sessionId || record.session.revision !== revision) fail('conflict')
        if (!canArchive(root, record)) fail('illegal')
        const backup = '.teacher-archive-' + randomUUID() + '.bak'
        const target = join(root, backup)
        if (lstatSync(target, { throwIfNoEntry: false })) fail('conflict')
        // To restore offline, move the backup to <courseId>.json only if absent.
        renameSync(join(root, courseId + '.json'), target)
        return { courseId, revision, status: record.session.status, archive: backup }
      })
    })
  }

  function readResource(key) {
    const file = resourcePath(root, key)
    return guarded(() => directoryReady(root) ? readResourceFile(file, key) : null)
  }

  // Resource revisions and tutorial revisions have independent lifetimes.
  // A linked write can also guard the course under the same directory lock.
  function writeResource(key, revision, value, course = null, expected = {}) {
    return publish(key, revision, value, course, expected)
  }

  // Check capacity and revision before admitting an immutable body. The
  // catalog is published last, so a reader cannot see a dangling version.
  function writeLibrary(revision, items, digest, text) {
    if (typeof text !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) fail('invalid')
    const key = 'body-' + digest
    const file = resourcePath(root, key)
    const content = serialize({ key, revision: 1, value: text })
    if (Buffer.byteLength(content) > resourceLimit(key)) fail('capacity')
    return publish('library', revision, items, null, {}, { key, file, content, text })
  }

  function publish(key, revision, value, course, expected, body) {
    const file = resourcePath(root, key)
    if (!Number.isSafeInteger(revision) || revision < 0 || value === undefined) fail('invalid')
    if (revision === Number.MAX_SAFE_INTEGER) fail('capacity')
    const content = guarded(() => JSON.stringify({ schemaVersion: 1, key, revision: revision + 1, value }), 'invalid')
    if (Buffer.byteLength(content) > resourceLimit(key)) fail('capacity')
    const saved = guarded(() => parseJson(content), 'invalid')
    if (!Object.hasOwn(saved, 'value')) fail('invalid')
    return guarded(() => {
      directoryReady(root, true)
      return locked(root, () => {
        const current = readResourceFile(file, key)
        if ((current?.revision ?? 0) !== revision) fail('conflict')
        if (course) {
          if (!tutorialCourseKey(course.courseId)) fail('invalid')
          const actual = readRecord(root, course.courseId)?.session
          if (!actual || actual.sessionId !== course.sessionId ||
              (course.revision != null && actual.revision !== course.revision)) fail('conflict')
        }
        for (const [name, version] of Object.entries(expected)) {
          if (name !== key && (readResource(name)?.revision ?? 0) !== version) fail('conflict')
        }
        let created = false
        if (body) {
          const prior = readResourceFile(body.file, body.key)
          if (prior && prior.value !== body.text) fail('corrupt')
          if (!prior) {
            writeDocument(root, body.file, body.content)
            created = true
          }
        }
        try { writeDocument(root, file, content) } catch (error) {
          if (created) unlinkSync(body.file)
          throw error
        }
        return { revision: saved.revision, value: saved.value }
      })
    })
  }

  return { read, commit, list: () => list(), dashboard: () => list(true), archive, readResource, writeResource, writeLibrary }
}
