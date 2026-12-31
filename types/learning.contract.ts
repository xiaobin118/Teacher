import type { shortMemory, rememberPoints } from '../src/core/learning-memory.js'
import type { sourceRange } from '../src/core/source-range.js'
import type { queryParts } from '../src/core/query-parts.js'

type Assert<T extends true> = T
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Context = Parameters<typeof shortMemory>[0]
type Snapshot = ReturnType<typeof shortMemory>
type Points = ReturnType<typeof rememberPoints>

type MemoryChecks = [
  Assert<Equal<Points[number], { point: string, at: number }>>,
  Assert<Equal<Context['events'][number], { topic: string, timestamp: number }>>,
  Assert<Equal<Snapshot, { topics: string[], current?: string }>>,
  Assert<Equal<keyof Snapshot, 'topics' | 'current'>>,
  Assert<{ recentPoints: Points } extends Context['checkpoint'] ? true : false>,
  Assert<{ point: string, at: string } extends Points[number] ? false : true>,
]

type RetrievalChecks = [
  Assert<Equal<ReturnType<typeof queryParts>, [string] | [string, string]>>,
  Assert<Equal<ReturnType<typeof sourceRange>,
    { start: number, end: number, line: number, endLine: number } | undefined>>,
  Assert<{ startLine: string } extends Parameters<typeof sourceRange>[1] ? false : true>,
]
