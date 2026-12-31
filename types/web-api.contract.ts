import type { campusApi } from '../web/campus-api.js'
import type { initialSelection, progressSelection } from '../web/campus-model.js'
import type { experimentApi } from '../web/experiment-api.js'

type Assert<T extends true> = T
type Accepts<T, Input> = [Input] extends [T] ? true : false
type Rejects<T, Input> = [Input] extends [T] ? false : true
type Equal<A, B> = Accepts<A, B> extends true ? Accepts<B, A> : false

type Lab = ReturnType<typeof experimentApi>
type Draft = Parameters<Lab['save']>[0]
type Observation = Parameters<Lab['observe']>
type Current = { experimentId: string, revision: number }
type Counts = { observed: number, predicted: number }
type Saved = Awaited<ReturnType<Lab['save']>>
type Reported = Awaited<ReturnType<Lab['observe']>>
type Opened = Awaited<ReturnType<Lab['open']>>

type ExperimentChecks = [
  Assert<Accepts<Draft, { courseId: undefined, spec: Opened['spec'], model: null }>>,
  Assert<Rejects<Draft, { courseId: number, spec: Opened['spec'] }>>,
  Assert<Rejects<Draft, { courseId: string }>>,
  Assert<Rejects<Draft, { spec: { title: string } }>>,
  Assert<Equal<Saved['courseId'], string | null>>,
  Assert<Equal<Saved['observation'], null>>,
  Assert<Accepts<Observation, [Saved, Counts]>>,
  Assert<Accepts<Observation, [Current, Counts & { variant: number }]>>,
  Assert<Rejects<Observation, [{ experimentId: string }, Counts]>>,
  Assert<Rejects<Observation, [{ experimentId: string, revision: string }, Counts]>>,
  Assert<Rejects<Observation, [Current, { observed: number, predicted: string }]>>,
  Assert<Rejects<Observation, [Current, Counts & { variant: string }]>>,
  Assert<Equal<Reported['observation']['complete'], boolean>>,
  Assert<Equal<keyof Observation[1], 'observed' | 'predicted' | 'variant'>>,
]

type Campus = ReturnType<typeof campusApi>
type Options = Parameters<typeof campusApi>[0]
type Handlers = Pick<Options, 'call' | 'newCourseId' | 'onCreated'>
type Update = Parameters<Campus['update']>
type View = Awaited<ReturnType<Campus['open']>>
type Page = Awaited<ReturnType<Campus['unit']>>
type Import = Parameters<Campus['apply']>[0]
type Website = { kind: 'website', title: string, content: string }

type CampusChecks = [
  Assert<Accepts<Parameters<typeof initialSelection>, [View]>>,
  Assert<Accepts<Parameters<typeof progressSelection>, [View, View, string]>>,
  Assert<Equal<ReturnType<typeof progressSelection>, View['units'][number] | undefined>>,
  Assert<Rejects<Parameters<typeof progressSelection>, [View, Omit<View, 'revision'>, string]>>,
  Assert<Accepts<Options, Handlers>>,
  Assert<Accepts<Options, Handlers & { courseId: string, sessionId: string }>>,
  Assert<Rejects<Options, Handlers & { courseId: number, sessionId: string }>>,
  Assert<Rejects<Options, Handlers & { courseId: string }>>,
  Assert<Equal<View['revision'], number>>,
  Assert<Equal<Page['nextOffset'], number | null>>,
  Assert<Accepts<Update, [number, { focus: null }]>>,
  Assert<Rejects<Update, [string, { focus: string }]>>,
  Assert<Rejects<Update, [number, { track: 'official', focus: string }]>>,
  Assert<Rejects<Update, [number, { unitId: string, completed: boolean }]>>,
  Assert<Accepts<Import, Website & { url: string }>>,
  Assert<Rejects<Import, Website>>,
]
