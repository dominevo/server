/** use-title-facts — the facts box of a title's page: the file's, then who made it. */
import { useKitLanguage } from '@dominevo/viewer-kit'
import type { MediaItemDetail, MediaPerson } from '@dominevo/types'
import type { MediaFact } from './components/MediaFactsBox.js'
import { fileFacts, type FileFact } from './media-file-facts.js'
import { useMediaT } from './use-media-t.js'

const LABEL_KEY: Readonly<Record<FileFact['key'], string>> = {
  video: 'media.facts.video',
  audio: 'media.facts.audio',
  subtitles: 'media.facts.subtitles',
}

export interface TitleMakers {
  readonly labelKey: 'media.info.directors' | 'media.info.creators'
  readonly people: readonly MediaPerson[]
}

export function useTitleFacts(
  detail: MediaItemDetail | null | undefined,
  makers?: TitleMakers,
): readonly MediaFact[] {
  const t = useMediaT()
  const locale = useKitLanguage().resolved
  const facts = fileFacts(detail, locale, {
    unnamed: (count) => t('media.facts.unnamed', { count }),
    none: t('media.facts.none'),
  }).map(({ key, value }) => ({ label: t(LABEL_KEY[key]), value }))
  if (makers === undefined || makers.people.length === 0) return facts
  const names = makers.people.map((person) => person.name).join(', ')
  return [...facts, { label: t(makers.labelKey), value: names }]
}
