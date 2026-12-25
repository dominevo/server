/** What a node answers after an upload: over a ticket as a value, over a node stream as one JSON line. */
import {
  type NetLostAccess,
  NetLostAccessSchema,
  type NetReachWrittenResult,
} from '@dominevo/types'
import { z } from 'zod'

export type UploadWritten = Extract<NetReachWrittenResult, { kind: 'written' }>

export const writtenAnswer = (bytes: number, lostAccess: NetLostAccess | null): UploadWritten => ({
  kind: 'written',
  bytes,
  ...(lostAccess === null ? {} : { lostAccess }),
})

const UploadAnswerSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('written'),
    bytes: z.number(),
    // A node newer than this hub may say something it does not know: the file is written all the same.
    lostAccess: NetLostAccessSchema.optional().catch(undefined),
  }),
  z.object({ kind: z.literal('refused'), reason: z.string() }),
])
export type UploadAnswer = z.infer<typeof UploadAnswerSchema>

/** The node's line after an upload's EOF. No usable line is a failure: nothing says the file was written. */
export function parseUploadAnswer(text: string): UploadAnswer {
  try {
    const parsed = UploadAnswerSchema.safeParse(JSON.parse(text.split('\n')[0] ?? ''))
    if (parsed.success) return parsed.data
  } catch {
    // Not JSON: no usable answer.
  }
  return { kind: 'refused', reason: 'failed' }
}
