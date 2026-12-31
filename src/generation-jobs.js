import { z } from 'zod'

const identity = z.strictObject({ id: z.uuid() })

// Per-listener jobs are never persisted or replayed on reconnect. A read
// failure must not reissue a request that consumes model quota.
export function generationJobs({ start, cancel, input, execute, failure }) {
  const jobs = new Map()
  const failed = message => ({ status: 'failed', message })
  return {
    handle(command, body) {
      const parsed = (command === start ? input : identity).safeParse(body)
      if (!parsed.success) throw Object.assign(Error('invalid'), { code: 'invalid' })
      if (command !== start) {
        const job = jobs.get(parsed.data.id)
        if (!job) return failed('任务已过期。')
        if (command === cancel && !job.saving && job.result.status === 'running') {
          job.result = failed('已停止。')
          job.controller.abort()
        }
        return job.result
      }
      const args = parsed.data
      if ([...jobs.values()].some(j => j.result.status === 'running')) throw Object.assign(Error('busy'), { code: 'busy' })
      const id = crypto.randomUUID()
      if (jobs.size >= 12) jobs.delete(jobs.keys().next().value)
      const job = { result: { status: 'running' }, controller: new AbortController() }
      jobs.set(id, job)
      const timer = setTimeout(() => {
        if (!job.saving) {
          job.result = failed('生成超时，请稍后重试。')
          job.controller.abort()
        }
      }, 180000)
      execute(args, job).then(result => {
        job.result = { ...result, status: 'completed' }
      }).catch(error => {
        if (job.controller.signal.aborted) return
        job.result = failed(failure(error, job))
      }).finally(() => clearTimeout(timer))
      return { id }
    },
    close() { for (const job of jobs.values()) job.controller.abort(); jobs.clear() },
  }
}
