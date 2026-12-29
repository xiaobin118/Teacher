import { fileURLToPath } from 'node:url'
import { isAbsolute } from 'node:path'
import { createDesktopStore } from './adapters/desktop.js'
import { createTeacher } from './service.js'

export function localTeacher() {
  const root = process.env.TEACHER_DATA_DIR ?? fileURLToPath(new URL('../.teacher/', import.meta.url))
  if (!isAbsolute(root)) throw Object.assign(new Error('invalid'), { code: 'invalid' })
  return createTeacher(createDesktopStore(root))
}
