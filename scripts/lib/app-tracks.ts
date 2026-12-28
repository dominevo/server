/**
 * `app-tracks.json`: which published build of each native app is the stable one and which is the beta
 * (planning#909). The file holds no bytes: a build is named by the npm version of the addon that first
 * carried it and by the digests of its two bundles, so any later publish can put the same bytes back.
 *
 * Every change of the file is one of the functions here, and `trackChanges` tells them apart again:
 * that is what `scripts/check-app-tracks.ts` holds every commit to.
 */
import { isDeepStrictEqual } from 'node:util'
import { AppAssetDigestSchema, AppBuildSignatureSchema } from '@dominevo/types'
import { z } from 'zod'

export const APP_TRACKS_FILE = 'app-tracks.json'

const BuildRefSchema = z.strictObject({
  /** The npm version of the addon that carries the bytes, and the directory they are in there. */
  published: z.string().regex(/^\d+\.\d+\.\d+/),
  dir: z.string().min(1),
  /** What a person reads, and keeps through a promotion. */
  version: z.string().min(1),
  hostApi: z.number().int().min(1),
  nativeModules: z.array(z.string().min(1)),
  native: AppAssetDigestSchema,
  web: AppAssetDigestSchema,
  /** Written by the signing job once there is one: over the two digests above, never over the files. */
  signature: AppBuildSignatureSchema.optional(),
})
export type BuildRef = z.infer<typeof BuildRefSchema>

const TrackedAppSchema = z.strictObject({
  /** The addon in this repository. */
  package: z.string().regex(/^packages\/[a-z0-9-]+$/),
  /** Where its build writes the app, inside the package. */
  dir: z.string().regex(/^dist\/[\w./-]+$/),
  /** `null`: never promoted, so only a phone that takes betas sees the app. */
  stable: BuildRefSchema.nullable(),
  /** Equal to `stable` while there is no newer build. `null`: tracked from the start, not published yet. */
  beta: BuildRefSchema.nullable(),
})
export type TrackedApp = z.infer<typeof TrackedAppSchema>

const AppTracksSchema = z.strictObject({ apps: z.record(z.string().min(1), TrackedAppSchema) })
export type AppTracks = z.infer<typeof AppTracksSchema>

export const parseAppTracks = (text: string): AppTracks => AppTracksSchema.parse(JSON.parse(text))
export const printAppTracks = (tracks: AppTracks): string => `${JSON.stringify(tracks, null, 2)}\n`

/** Two builds are the same build when their bytes are, whatever they are called. */
export function sameBytes(a: BuildRef | null, b: BuildRef | null): boolean {
  if (a === null || b === null) return a === b
  return a.native.sha256 === b.native.sha256 && a.web.sha256 === b.web.sha256
}

export function trackedApp(tracks: AppTracks, appId: string): TrackedApp {
  const app = tracks.apps[appId]
  if (app === undefined) throw new Error(`${appId} is not in ${APP_TRACKS_FILE}`)
  return app
}

const withApp = (tracks: AppTracks, appId: string, app: TrackedApp): AppTracks => ({
  apps: { ...tracks.apps, [appId]: app },
})

/** The beta of ONE app becomes its stable build. Nothing else in the file moves. */
export function promote(tracks: AppTracks, appId: string): AppTracks {
  const app = trackedApp(tracks, appId)
  if (app.beta === null) throw new Error(`${appId} has no beta to promote`)
  if (sameBytes(app.stable, app.beta)) throw new Error(`the beta of ${appId} is already stable`)
  return withApp(tracks, appId, { ...app, stable: app.beta })
}

/** A new build of ONE app is its beta. Bytes already known keep the name they have. */
export function releaseBeta(tracks: AppTracks, appId: string, build: BuildRef): AppTracks {
  const app = trackedApp(tracks, appId)
  const known = [app.beta, app.stable].find((ref) => sameBytes(ref, build)) ?? build
  return withApp(tracks, appId, { ...app, beta: known })
}

/** The stable builds an app has had in the given states of the file, the newest last. */
const stablesOf = (history: readonly AppTracks[], appId: string): readonly BuildRef[] =>
  history.flatMap(({ apps }) => apps[appId]?.stable ?? [])

/**
 * ONE app goes back to a build that was its stable one before, named by its `version`. `history` is the
 * file as git remembers it: only a build that was already promoted, or tracked as stable, can come back.
 */
export function restore(
  tracks: AppTracks,
  appId: string,
  version: string,
  history: readonly AppTracks[],
): AppTracks {
  const app = trackedApp(tracks, appId)
  const earlier = stablesOf(history, appId)
  const build = earlier.findLast((ref) => ref.version === version)
  if (build === undefined) {
    const known = [...new Set(earlier.map((ref) => ref.version))].join(', ')
    throw new Error(`${version} was never the stable build of ${appId}; these were: ${known}`)
  }
  if (sameBytes(app.stable, build)) throw new Error(`${version} of ${appId} is already stable`)
  return withApp(tracks, appId, { ...app, stable: build })
}

export type TrackChange =
  | {
      readonly kind: 'promoted' | 'restored' | 'beta-released' | 'added'
      readonly appId: string
    }
  | { readonly kind: 'refused'; readonly appId: string; readonly reason: string }

/** What `track` writes: one build, from the app's own directory, as stable and beta; or none yet. */
const isAsTracked = ({ dir, stable, beta }: TrackedApp): boolean =>
  isDeepStrictEqual(stable, beta) && (stable === null || stable.dir === dir)

function changeOf(
  appId: string,
  before: TrackedApp | undefined,
  after: TrackedApp | undefined,
  earlier: readonly BuildRef[],
): TrackChange {
  const refused = (reason: string): TrackChange => ({ kind: 'refused', appId, reason })
  if (after === undefined) return refused('the app is gone: its stable build would be overwritten')
  if (before === undefined)
    return isAsTracked(after)
      ? { kind: 'added', appId }
      : refused('an app is added by `app-tracks track`, with the one build npm serves or with none')
  if (after.package !== before.package || after.dir !== before.dir) return refused('the app moved')
  const stableMoved = !isDeepStrictEqual(before.stable, after.stable)
  const betaMoved = !isDeepStrictEqual(before.beta, after.beta)
  if (stableMoved && betaMoved) return refused('stable and beta changed together')
  if (betaMoved && after.beta === null) return refused('the beta is gone')
  if (betaMoved) return { kind: 'beta-released', appId }
  if (after.stable !== null && isDeepStrictEqual(after.stable, before.beta))
    return { kind: 'promoted', appId }
  if (earlier.some((ref) => isDeepStrictEqual(ref, after.stable)))
    return { kind: 'restored', appId }
  return refused('the new stable build is not the beta that was there, nor an earlier stable build')
}

/**
 * What one commit did to the file. A promotion, and a return to an older build, is one app and nothing
 * else; betas may come together, because one publish of an addon can carry several apps. `history` is the
 * file before `before`: an older stable build is one it names.
 */
export function trackChanges(
  before: AppTracks,
  after: AppTracks,
  history: readonly AppTracks[] = [],
): readonly TrackChange[] {
  const ids = [...new Set([...Object.keys(before.apps), ...Object.keys(after.apps)])]
  const changes = ids
    .filter((id) => !isDeepStrictEqual(before.apps[id], after.apps[id]))
    .map((id) => changeOf(id, before.apps[id], after.apps[id], stablesOf(history, id)))
  if (changes.length < 2) return changes
  return changes.map((change) =>
    change.kind === 'promoted' || change.kind === 'restored'
      ? { kind: 'refused', appId: change.appId, reason: 'a promotion changes one app alone' }
      : change,
  )
}
