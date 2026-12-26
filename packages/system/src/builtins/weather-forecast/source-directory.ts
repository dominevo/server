/**
 * The sources of every `weather-forecast-source` provider, under one hub-wide id
 * (`<addonId>:<sourceId>`), and the stored choice of one of them (D1285).
 */
import {
  type IWeatherForecastSourceProvider,
  type RecordKindHandle,
  type WeatherSourceInfo,
} from '@dominevo/types'
import { settleSourcesWithTimeout } from '../shared/settle-sources.js'
import type { WeatherChoiceBody } from './record-kinds.js'

const LIST_TIMEOUT_MS = 5_000
const CHOICE_ROW_ID = 'source'

export interface WeatherSourceHolder {
  readonly addonId: string
  readonly provider: IWeatherForecastSourceProvider
}

export interface DirectorySource {
  /** The stamped id. */
  readonly id: string
  readonly addonId: string
  readonly provider: IWeatherForecastSourceProvider
  readonly info: WeatherSourceInfo
}

export interface SourceListing {
  readonly sources: readonly DirectorySource[]
  readonly unanswered: readonly string[]
}

/** `missing`: its addon answered without it, or is not there. `unanswered`: nobody knows now. */
export type SourceLookup =
  | { readonly state: 'found'; readonly source: DirectorySource }
  | { readonly state: 'missing' }
  | { readonly state: 'unanswered' }

export function stampSourceId(addonId: string, localId: string): string {
  return `${addonId}:${localId}`
}

export interface SourceDirectoryDeps {
  readonly holders: () => readonly WeatherSourceHolder[]
  readonly choice: RecordKindHandle<WeatherChoiceBody>
  readonly defaultSourceId: string
}

export class SourceDirectory {
  constructor(private readonly deps: SourceDirectoryDeps) {}

  get defaultSourceId(): string {
    return this.deps.defaultSourceId
  }

  /** The chosen source id. A choice whose source is gone stays the choice: nothing replaces it. */
  async selectedId(): Promise<string> {
    const row = await this.deps.choice.get(CHOICE_ROW_ID)
    return row?.data.sourceId ?? this.deps.defaultSourceId
  }

  async select(sourceId: string | null): Promise<void> {
    await this.deps.choice.put({ id: CHOICE_ROW_ID, data: { sourceId } })
  }

  list(): Promise<SourceListing> {
    return this.listOf(this.deps.holders())
  }

  /** One source, asking only the addon its id names. */
  async find(sourceId: string): Promise<SourceLookup> {
    const listing = await this.listOf(
      this.deps.holders().filter((holder) => sourceId.startsWith(`${holder.addonId}:`)),
    )
    const source = listing.sources.find((entry) => entry.id === sourceId)
    if (source !== undefined) return { state: 'found', source }
    return listing.unanswered.length > 0 ? { state: 'unanswered' } : { state: 'missing' }
  }

  private async listOf(holders: readonly WeatherSourceHolder[]): Promise<SourceListing> {
    const settled = await settleSourcesWithTimeout<DirectorySource>(
      holders.map(
        ({ addonId, provider }) =>
          [
            addonId,
            async () =>
              (await provider.listSources()).map((info) => ({
                id: stampSourceId(addonId, info.id),
                addonId,
                provider,
                info,
              })),
          ] as const,
      ),
      LIST_TIMEOUT_MS,
    )
    return {
      sources: settled.flatMap(([, result]) => (result.ok ? result.value : [])),
      unanswered: settled.flatMap(([addonId, result]) => (result.ok ? [] : [addonId])),
    }
  }
}
