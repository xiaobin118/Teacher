// Compile-only contracts. Inference must follow validation, including transforms.
import { z } from 'zod'
import { validated } from '../src/command-registry.js'
import { openRepository } from '../src/shared/repository.js'
import { publicError } from '../src/shared/errors.js'

type Assert<T extends true> = T
type Rejects<T, Wrong> = Wrong extends T ? false : true

const snapshot = z.strictObject({ revision: z.int().positive(), value: z.array(z.string()) })
const bank = openRepository({ readResource: () => null }, 'sample', snapshot, [])
const optional = openRepository({ readResource: () => null }, 'optional', snapshot)
type OptionalRead = Assert<undefined extends typeof optional.value ? true : false>
type RequiredRead = Assert<Rejects<typeof bank.value, undefined>>
type RequiredWrite = Assert<Rejects<Parameters<typeof optional.save>[0], undefined>>
const revision: number = bank.save(['topic'], { courseId: 'math', sessionId: 'one' }, { graph: 1 })
type Save = Parameters<typeof bank.save>
type Payload = Assert<Rejects<Save[0], number[]>>
type Owner = Assert<Rejects<Save[1], {courseId: string}>>
type Guard = Assert<Rejects<Save[2], {graph: string}>>
type PublicCode = Assert<Rejects<ReturnType<typeof publicError>['error'], 'private'>>

validated({ count: z.string().transform(s => s.length) }, (context, command, count) => {
  type Parsed = Assert<Rejects<typeof count, string>>
  return count.toFixed()
})
