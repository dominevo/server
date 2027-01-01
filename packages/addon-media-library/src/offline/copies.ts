/**
 * The offline methods that answer about copies: what can be taken, asking for it, the list, the
 * drop, and what a phone may keep. The person is the caller's; the title is judged on every call.
 */
import type {
  IMediaLibraryProvider,
  MediaOfflineCopy,
  MediaOfflinePlan,
  MediaOfflinePrepareResult,
  MediaOfflineVerdict,
} from '@dominevo/types'
import { streamsOf } from '../rows.js'
import {
  audioTracksOf,
  copyIdOf,
  offeredSubtitles,
  type OfflineFilm,
  offlineVideo,
} from './choices.js'
import { codeOf, needsMaking, type OfflineContext, standingsOf } from './context.js'
import { expireCopy } from './lifecycle.js'
import type { CopyRow } from './repo.js'

export type OfflineCopies = Pick<
  IMediaLibraryProvider,
  | 'offlineOptions'
  | 'prepareOfflineCopy'
  | 'listOfflineCopies'
  | 'dropOfflineCopy'
  | 'checkOfflineCopies'
>

/** The film as the caller may take it now; `null` when hidden, unknown or without its file. */
export async function filmOf(ctx: OfflineContext, userId: string, itemId: string) {
  const catalogued = await ctx.file(userId, itemId)
  if (catalogued === null) return null
  const path = await ctx.servable(catalogued.path)
  const version = path === null ? null : await ctx.stat(path)
  if (path === null || version === null) {
    ctx.logger.warn('film not taken offline: its file is not there, or is outside the library', {
      tags: { itemId },
      meta: { reason: path === null ? 'not-servable' : 'gone' },
    })
    return null
  }
  const { row } = catalogued
  const film: OfflineFilm = {
    container: row.container,
    probed: row.probeOk,
    streams: streamsOf(row),
  }
  const durationSec = row.probeOk && row.durationMs !== null ? row.durationMs / 1000 : null
  return { path, version, film, durationSec }
}

/** A list of subtitle files that cannot be read costs the files, never the film. */
async function filesOf(ctx: OfflineContext, userId: string, itemId: string) {
  try {
    return await ctx.subtitleFiles(userId, itemId)
  } catch (error) {
    ctx.logger.warn('the subtitle files of a film could not be listed', {
      tags: { itemId },
      meta: { code: codeOf(error) },
    })
    return []
  }
}

export function createOfflineCopies(ctx: OfflineContext): OfflineCopies {
  return {
    offlineOptions: async ({ itemId, player, caller }) => {
      const found = await filmOf(ctx, caller.userId, itemId)
      if (found === null) return null
      const decided = offlineVideo(found.film, player, [])
      const subtitles = offeredSubtitles(found.film, await filesOf(ctx, caller.userId, itemId)).map(
        ({ id, name, language, forced }) => ({ id, name, language, forced }),
      )
      const base = { audioTracks: audioTracksOf(found.film), subtitles }
      if (!decided.ok) {
        const unavailable =
          decided.reason === 'unknown-track' ? 'picture-conversion-needed' : decided.reason
        return { ...base, choices: [], unavailable }
      }
      return {
        ...base,
        unavailable: null,
        choices: [
          {
            choice: 'original' as const,
            sizeBytes: found.version.size,
            // A file made from the film is about its size, not exactly.
            sizeEstimated: decided.video !== null,
            mustPrepare: decided.video !== null,
          },
        ],
      }
    },

    prepareOfflineCopy: async (input) => {
      const { itemId, clientId, player, choice, audioTracks, caller } = input
      const { userId } = caller
      const tags = { itemId }
      const refused = (
        reason: Extract<MediaOfflinePrepareResult, { ok: false }>['reason'],
      ): MediaOfflinePrepareResult => {
        ctx.logger.info('offline copy refused', { tags, meta: { reason, choice } })
        return { ok: false, reason }
      }
      const found = await filmOf(ctx, userId, itemId)
      const item = found === null ? undefined : await ctx.item(userId, itemId)
      if (found === null || item === undefined) return null
      if (choice !== 'original') return refused('not-offered')
      const decided = offlineVideo(found.film, player, audioTracks)
      if (!decided.ok)
        return refused(decided.reason === 'unknown-track' ? 'unknown-track' : 'not-offered')

      const offered = offeredSubtitles(found.film, await filesOf(ctx, userId, itemId))
      const chosen = [...new Set(input.subtitles)].toSorted()
      const picked = chosen.flatMap((id) => offered.filter((subtitle) => subtitle.id === id))
      if (picked.length !== chosen.length) return refused('unknown-track')

      const plan: MediaOfflinePlan = {
        video: decided.video,
        videoStream: decided.videoStream,
        subtitles: picked.flatMap(({ source }) =>
          source.kind === 'track' ? [{ stream: source.stream, format: source.format }] : [],
        ),
        durationSec: found.durationSec,
        size: found.version.size,
        mtimeMs: found.version.mtimeMs,
      }
      const id = copyIdOf({
        itemId,
        choice,
        video: plan.video,
        subtitles: chosen,
        ...found.version,
      })
      if (needsMaking(plan)) {
        try {
          const made = await ctx.converter.make({ jobId: id, itemId, userId, plan })
          if (!made.ok) return refused('conversion-off')
        } catch (error) {
          ctx.logger.warn('offline copy: the converter does not take it', {
            tags,
            meta: { code: codeOf(error) },
          })
          return refused('converter-unavailable')
        }
      }
      const now = ctx.now()
      const held = await ctx.repo.copy(id)
      // A copy that failed or is gone starts again under the same id.
      const open = held !== null && held.state === 'open'
      await ctx.repo.putCopy({
        id,
        itemId,
        parentId: item.parentId,
        choice,
        plan,
        subtitles: chosen,
        ...found.version,
        state: 'open',
        failure: null,
        createdAt: open ? held.createdAt : now,
        askedAt: now,
        readyAt: open ? held.readyAt : needsMaking(plan) ? null : now,
      })
      await ctx.repo.putHolder({ copyId: id, userId, clientId, askedAt: now, droppedAt: null })
      ctx.logger.info('offline copy asked for', {
        tags: { ...tags, copyId: id },
        meta: { choice, video: plan.video === null ? 'as-it-is' : 'copy' },
      })
      ctx.announce(id)
      return { ok: true, copyId: id }
    },

    listOfflineCopies: async ({ clientId, caller }) => {
      const { userId } = caller
      const holdings = (await ctx.repo.heldBy(userId, clientId)).filter(
        (holder) => holder.droppedAt === null,
      )
      const copies: CopyRow[] = []
      for (const holder of holdings) {
        const copy = await ctx.repo.copy(holder.copyId)
        if (copy === null || copy.state === 'expired') continue
        if ((await ctx.refusal(userId, copy.itemId, copy.parentId)) === null) copies.push(copy)
      }
      const standings = await standingsOf(ctx, userId, copies)
      return standings.map(
        ({ copy, state, percent }): MediaOfflineCopy => ({
          copyId: copy.id,
          itemId: copy.itemId,
          choice: copy.choice,
          state,
          percent,
          reason: state === 'failed' ? copy.failure : null,
        }),
      )
    },

    dropOfflineCopy: async ({ copyId, clientId, caller }) => {
      const { userId } = caller
      const holders = await ctx.repo.holdersOf(copyId)
      const mine = holders.find(
        (row) => row.userId === userId && row.clientId === clientId && row.droppedAt === null,
      )
      if (mine === undefined) return { dropped: false }
      await ctx.repo.putHolder({ ...mine, droppedAt: ctx.now() })
      await ctx.repo.dropTickets({ copyId, userId, clientId })
      const copy = await ctx.repo.copy(copyId)
      const others = holders.some((row) => row !== mine && row.droppedAt === null)
      if (copy !== null && copy.state !== 'expired' && !others)
        await expireCopy(ctx, copy, 'dropped')
      return { dropped: true }
    },

    checkOfflineCopies: async ({ copyIds, caller }) => {
      const { userId } = caller
      const verdicts: MediaOfflineVerdict[] = []
      for (const copyId of copyIds) {
        const copy = await ctx.repo.copy(copyId)
        // An id the hub does not know says nothing: nothing is removed on a guess.
        if (copy === null) {
          verdicts.push({ copyId, verdict: 'keep' })
          continue
        }
        const holders = await ctx.repo.holdersOf(copyId)
        if (!holders.some((row) => row.userId === userId)) {
          verdicts.push({ copyId, verdict: 'remove', reason: 'signed-out-elsewhere' })
          continue
        }
        const refusal = await ctx.refusal(userId, copy.itemId, copy.parentId)
        verdicts.push(
          refusal === null
            ? { copyId, verdict: 'keep' }
            : {
                copyId,
                verdict: 'remove',
                reason: refusal === 'age' ? 'age-limit' : 'no-longer-allowed',
              },
        )
      }
      return verdicts
    },
  }
}
