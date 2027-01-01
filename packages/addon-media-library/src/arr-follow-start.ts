/** Starting a follow import of both apps, or of one: what it reads, and what it answers. */
import type { ArrFollowImportController, ArrFollowMode } from './arr-follow-import-controller.js'
import type { ArrFollowDeps } from './arr-follow-import.js'

export type ArrFollowKind = 'series' | 'movie'

export interface ArrFollowStartAnswer {
  readonly started: boolean
  readonly message: string
  readonly refused: 'no-arr-connection' | 'already-running' | null
}

const APP_NAME: Readonly<Record<ArrFollowKind, string>> = { series: 'Sonarr', movie: 'Radarr' }

/** With `only`, the other app is neither read nor unpinned, and the answer names only this one. */
export function startArrFollow(
  controller: ArrFollowImportController,
  mode: ArrFollowMode,
  only: ArrFollowKind | undefined,
  deps: ArrFollowDeps,
): ArrFollowStartAnswer {
  const result = controller.start(mode, {
    ...deps,
    ...(only === undefined ? {} : { only }),
    series: only === 'movie' ? null : deps.series,
    movies: only === 'series' ? null : deps.movies,
  })
  const app = only === undefined ? 'Sonarr and Radarr' : APP_NAME[only]
  if (result.started)
    return {
      started: true,
      message: `Follow import from ${app} ${mode === 'run' ? 'run' : 'preview'} started: read the report with arrFollowImportStatus`,
      refused: null,
    }
  return {
    started: false,
    refused: result.reason,
    message:
      result.reason === 'no-arr-connection'
        ? `Set the ${only === undefined ? 'Sonarr or Radarr' : APP_NAME[only]} URL and API key first: the import reads them`
        : 'A follow import is already running',
  }
}
