/** Moving files of a title to the bin: what would happen, and doing it. */
import { randomUUID } from 'node:crypto'
import type { MediaFileOutcome, MediaFileRefusal, MediaStopFetching } from '@dominevo/types'
import { snapshotOf } from './catalogue.js'
import type { BinContext } from './context.js'
import { binPathOf, checkLibraryFile, type KnownVersion } from './disk.js'
import type { BinFileRow } from './records.js'
import { companionsWith, fileIdOf, stateOf, type Title, type TitleVideo } from './title.js'

export interface Selection {
  readonly videos: readonly TitleVideo[]
  /** Ids the title does not hold. */
  readonly unknown: readonly string[]
  /** Every video file of the title is chosen. */
  readonly whole: boolean
}

export function selectionOf(title: Title, fileIds: readonly string[] | undefined): Selection {
  if (fileIds === undefined) return { videos: title.videos, unknown: [], whole: true }
  const wanted = new Set(fileIds)
  const videos = title.videos.filter((video) => wanted.has(video.file.id))
  const held = new Set(videos.map((video) => video.file.id))
  return {
    videos,
    unknown: [...wanted].filter((id) => !held.has(id)),
    whole: videos.length === title.videos.length,
  }
}

/**
 * A film is dropped by unfollowing it, a series only as a whole: there is no way to say that single
 * episodes are not wanted.
 */
export function stopFetchingOf(
  kind: Title['kind'],
  followed: boolean,
  whole: boolean,
): MediaStopFetching {
  if (!followed) return 'not-needed'
  if (whole) return 'possible'
  return kind === 'movie' ? 'not-needed' : 'unavailable'
}

interface Planned {
  readonly row: BinFileRow
  readonly expected: KnownVersion
  readonly video: TitleVideo | null
  /** The video paths a companion waits for. */
  readonly owners: readonly string[]
}

export interface MoveResult {
  readonly entryId: string | null
  readonly moved: number
  readonly movedBytes: number
  readonly results: readonly MediaFileOutcome[]
  /** Every video file of the title went to the bin. */
  readonly all: boolean
}

interface Plan {
  readonly entryId: string
  readonly files: readonly Planned[]
  readonly refused: readonly MediaFileOutcome[]
}

async function refusalOf(ctx: BinContext, video: TitleVideo): Promise<MediaFileRefusal | null> {
  if (ctx.deps.isScanning()) return 'scanning'
  const state = await stateOf(stateDeps(ctx), video.itemIds, video.mtimeMs)
  return state === 'free' ? null : state
}

export const stateDeps = (ctx: BinContext) => ({
  db: ctx.deps.db,
  activity: ctx.deps.activity,
  now: ctx.deps.now,
  invalid: ctx.invalid,
})

/** Every check that can be made before anything is written. */
async function planOf(ctx: BinContext, title: Title, selection: Selection): Promise<Plan> {
  const entryId = `bin_${ctx.deps.now().toString(36)}_${randomUUID().slice(0, 8)}`
  const roots = await ctx.deps.roots()
  const files: Planned[] = []
  const refused: MediaFileOutcome[] = selection.unknown.map((id) => ({
    id,
    name: '',
    refusal: 'missing',
  }))
  const add = async (
    path: string,
    name: string,
    expected: KnownVersion,
    video: TitleVideo | null,
    owners: readonly string[],
  ): Promise<MediaFileRefusal | null> => {
    const checked = await checkLibraryFile(path, roots, expected)
    if (!checked.ok) return checked.refusal
    const row: BinFileRow = {
      id: `${entryId}:${String(files.length).padStart(5, '0')}`,
      entryId,
      name,
      fromPath: checked.value.real,
      cataloguePath: path,
      binPath: binPathOf(checked.value, entryId),
      sizeBytes: expected.sizeBytes,
      mtimeMs: expected.mtimeMs,
      isVideo: video !== null,
      state: 'moving',
    }
    files.push({ row, expected, video, owners })
    return null
  }
  const planned = new Set<string>()
  for (const video of selection.videos) {
    // The path is also checked first, so a link or a file outside the library is named as such.
    const refusal =
      (await refusalOf(ctx, video)) ??
      (video.indexed === null
        ? 'changed'
        : await add(video.path, video.file.name, video.indexed, video, []))
    if (refusal === null) planned.add(video.path)
    else refused.push({ id: video.file.id, name: video.file.name, refusal })
  }
  for (const companion of companionsWith(title, planned)) {
    const refusal = await add(companion.path, companion.name, companion, null, companion.videos)
    if (refusal !== null) {
      refused.push({ id: fileIdOf(companion.path), name: companion.name, refusal })
    }
  }
  return { entryId, files, refused }
}

export async function moveToBin(
  ctx: BinContext,
  userId: string,
  title: Title,
  selection: Selection,
): Promise<MoveResult> {
  const plan = await planOf(ctx, title, selection)
  const results: MediaFileOutcome[] = [...plan.refused]
  const moved = new Set<string>()
  let movedBytes = 0
  if (plan.files.length > 0) {
    const itemIds = new Set(plan.files.flatMap((entry) => entry.video?.itemIds ?? []))
    await ctx.records.open(
      {
        id: plan.entryId,
        itemId: title.item.id,
        title: title.item.title,
        kind: title.kind,
        binnedAt: ctx.deps.now(),
        userId,
        snapshot: await snapshotOf(ctx.deps.db, title, itemIds, ctx.invalid),
      },
      plan.files.map((entry) => entry.row),
    )
  }
  const roots = await ctx.deps.roots()
  for (const planned of plan.files) {
    const { row, video, expected } = planned
    // A companion stays with a video that stayed.
    if (video === null && !planned.owners.every((path) => moved.has(path))) {
      await ctx.records.drop(row.id)
      continue
    }
    const late = video === null ? null : await refusalOf(ctx, video)
    const written =
      late === null
        ? await ctx.deps.disk.moveIn({
            path: row.cataloguePath,
            roots,
            expected,
            binPath: row.binPath,
          })
        : { ok: false as const, refusal: late }
    const id = video?.file.id ?? fileIdOf(row.fromPath)
    if (written.ok) {
      await ctx.records.put({ ...row, state: 'binned' })
      movedBytes += row.sizeBytes
      if (video !== null) moved.add(video.path)
      results.push({ id, name: row.name, refusal: null })
    } else {
      await ctx.records.drop(row.id)
      results.push({ id, name: row.name, refusal: written.refusal })
    }
    ctx.deps.logger.debug('file for the bin', {
      meta: { name: row.name, refusal: written.ok ? null : written.refusal },
    })
  }
  await ctx.records.closeIfEmpty(plan.entryId)
  const count = results.filter((result) => result.refusal === null).length
  return {
    entryId: count > 0 ? plan.entryId : null,
    moved: count,
    movedBytes,
    results,
    all: selection.whole && title.videos.every((video) => moved.has(video.path)),
  }
}
