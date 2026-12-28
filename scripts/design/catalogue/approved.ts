/**
 * Drawings the operator approved and no code draws yet: `<dir>/<issue>/approved/<name>.json`, with its
 * pictures beside it. The format is documented in `docs/ui/design-workflow.md`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { SYSTEMS, type SystemId } from './model.js'

const SYSTEM_IDS: readonly SystemId[] = SYSTEMS.map(({ id }) => id)

const ApprovedFileSchema = z.strictObject({
  system: z.enum(SYSTEM_IDS),
  /** As the catalogue calls it, so that it stands beside what the app draws; a new name for a new widget. */
  widget: z.string().min(1),
  name: z.string().min(1),
  approved: z.iso.date(),
  pictures: z
    .array(
      z.strictObject({ look: z.enum(['dark', 'light', 'any']), file: z.string().regex(/\.png$/) }),
    )
    .min(1),
  note: z.string().min(1).optional(),
  /** The entry it turns into. Once the manifest has it, the drawing has to go. */
  becomes: z.string().min(1).optional(),
})

export interface ApprovedDrawing extends z.infer<typeof ApprovedFileSchema> {
  readonly id: string
  readonly issue: number
  /** Where its pictures are. */
  readonly dir: string
}

function readDrawing(dir: string, issue: number, file: string): ApprovedDrawing {
  const full = path.join(dir, file)
  let content: unknown
  try {
    content = JSON.parse(readFileSync(full, 'utf8'))
  } catch (error) {
    throw new Error(`${full} cannot be read`, { cause: error })
  }
  const parsed = ApprovedFileSchema.safeParse(content)
  if (!parsed.success) {
    throw new Error(`${full} is not an approved drawing: ${z.prettifyError(parsed.error)}`)
  }
  for (const picture of parsed.data.pictures) {
    if (path.basename(picture.file) !== picture.file || !existsSync(path.join(dir, picture.file))) {
      throw new Error(`${full} names "${picture.file}", which is not beside it`)
    }
  }
  return { ...parsed.data, id: `approved_${issue}_${path.basename(file, '.json')}`, issue, dir }
}

/** Of a directory with a folder per issue. One that is not there is an error, never "nothing approved". */
export function readApproved(root: string): readonly ApprovedDrawing[] {
  if (!existsSync(root)) throw new Error(`${root} is not there: no approved drawings can be read`)
  return readdirSync(root)
    .filter((issue) => /^\d+$/.test(issue))
    .toSorted((a, b) => Number(a) - Number(b))
    .flatMap((issue) => {
      const dir = path.join(root, issue, 'approved')
      if (!existsSync(dir)) return []
      return readdirSync(dir)
        .filter((file) => file.endsWith('.json'))
        .toSorted()
        .map((file) => readDrawing(dir, Number(issue), file))
    })
}

/** Those the code draws by now: they leave the planning clone, and the entry stays. */
export function builtDrawings(
  drawings: readonly ApprovedDrawing[],
  entryIds: ReadonlySet<string>,
): readonly ApprovedDrawing[] {
  return drawings.filter(({ becomes }) => becomes !== undefined && entryIds.has(becomes))
}
