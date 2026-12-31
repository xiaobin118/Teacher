// Browser-facing projections only. The services validate IDs, ranges and model consistency.
type Request<Commands extends Record<string, [unknown, unknown]>> =
  <K extends keyof Commands>(name: K, input: Commands[K][0]) => Promise<Commands[K][1]>

type Course = { courseId: string, goal: string }
type Owner = { courseId: string, sessionId: string }
type ExperimentFields = { title: string, question: string, transfer: string }
type Frame<T> = { label: string, value: T, note: string }
type TraceFrame = Frame<string> & { line: number, variables: { name: string, value: string }[] }
type ExperimentSpec = ExperimentFields & (
  | { kind?: never, unit: string, frames: Frame<number>[] }
  | { kind: 'state', unit: '', frames: Frame<string>[] }
  | { kind: 'trace', unit: '', language: string, code: string[], input?: string, frames: TraceFrame[],
      variants?: { input: string, frames: TraceFrame[] }[] }
)
type Model = ExperimentFields & {
  unit: string, initial: number, steps: number, expression: string, parameters: Record<string, number>
}
type Filter = { courseId?: string }
export type ExperimentDraft = { courseId?: string | undefined, spec: ExperimentSpec, model?: Model | null }
export type ExperimentVersion = { experimentId: string, revision: number }
export type Counts = { observed: number, predicted: number, variant?: number }
type Observation = Counts & { complete: boolean }
type Summary = ExperimentVersion & {
  courseId: string | null, title: string, steps: number, observation: Observation | null
}
export type ExperimentRequest = Request<{
  dashboard: [Record<string, never>, Course[]]
  experiment_list: [Filter, Summary[]]
  experiment_open: [{ experimentId: string }, Summary & { spec: ExperimentSpec, model?: Model }]
  experiment_save: [Filter & { spec: ExperimentSpec, model?: Model }, Summary & { observation: null }]
  experiment_observe: [ExperimentVersion & Counts, Summary & { observation: Observation }]
}>

type Track = 'official' | 'personal'
export type Edition = { title: string, content: string } &
  ({ kind: 'textbook', url?: never } | { kind: 'website', url: string })
type Link = { label: string, url: string }
export type LinkChange = Link & { action: 'add' | 'remove' }
export type CurriculumChange =
  | { focus: string | null, track?: never, unitId?: never }
  | { track: Track, focus?: never, unitId?: never }
  | ({ unitId: string, focus?: never, track?: never } & ({ starred: boolean } | { topic: string }))
type OutlineUnit = {
  id: string, title: string, level: number, line: number, endLine: number, objective: string,
  links: (Link & { kind: string, personal?: boolean })[]
}
type Outline = { title: string, warnings: string[], units: OutlineUnit[] }
type Unit = OutlineUnit & { completed: boolean, starred: boolean, topic: string, reason?: string }
export type Curriculum = Owner & {
  title: string, digest: string, kind: Edition['kind'], url?: string, track: Track,
  focus: string | null, revision: number, warnings: string[], units: Unit[]
}
type Page = Unit & {
  digest: string, offset: number, text: string, pageNumber: number,
  previousOffset: number | null, nextOffset: number | null
}
type Revision = Owner & { revision: number }
type CampusRequest = Request<{
  start: [Course, Owner]
  site_fetch: [{ url: string }, { content: string, repo?: string }]
  curriculum_draft: [Edition, Outline & { token?: never }]
  curriculum_preview: [Owner & Edition, Outline & { token: string }]
  curriculum_apply: [Owner & Edition & { token: string, reviewed: true }, Curriculum]
  curriculum_open: [Owner, Curriculum]
  curriculum_unit: [Owner & { unitId: string, offset?: number | undefined }, Page]
  curriculum_update: [Revision & CurriculumChange, Curriculum]
  curriculum_link: [Revision & LinkChange & { unitId: string }, Curriculum]
}>
export type CampusOptions = (Owner | { courseId?: undefined, sessionId?: undefined }) & {
  call: CampusRequest, newCourseId: () => string, onCreated: (created: Owner) => void
}
