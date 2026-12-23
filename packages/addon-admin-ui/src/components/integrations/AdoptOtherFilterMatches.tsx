/**
 * What a search in the adopt list would find under ANOTHER of the provider's discovery
 * granularities, and the way there. A search that finds nothing here read as "it cannot be adopted"
 * while the other list held the match.
 *
 * Provider-agnostic: it reads only the `{ id, label }` the provider declared and the shared
 * candidate shape. It asks nothing before a search is typed, and says nothing until the other list
 * has ANSWERED: pending and failed are not "no match".
 */
import type { AdoptionFilter } from '@dominevo/types'
import { Button, fuzzyMatch, useDeviceManagerAdoptionListCandidates } from '@dominevo/ui-library'
import { ArrowRight } from 'lucide-react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { ADOPT_FETCH_ALL_PAGE_SIZE, candidateSearchText } from './adopt-candidate-search'

interface AdoptOtherFilterMatchesProps {
  readonly addonId: string
  readonly integrationId: string
  /** The other granularity this line speaks for. */
  readonly filter: AdoptionFilter
  /** The text typed in the search box of the list on screen. */
  readonly search: string
  /** How many rows the list on screen shows for that search. */
  readonly shownHere: number
  /** Opens the other list; the search text is kept by the caller. */
  readonly onOpen: (filterId: string) => void
}

export function AdoptOtherFilterMatches({
  addonId,
  integrationId,
  filter,
  search,
  shownHere,
  onOpen,
}: AdoptOtherFilterMatchesProps): ReactElement | null {
  const { t } = useTranslation()
  const needle = search.trim()
  // The same input the list itself reads under that granularity, so opening it is a cache hit.
  const query = useDeviceManagerAdoptionListCandidates(
    {
      addonId,
      integrationId,
      page: 1,
      pageSize: ADOPT_FETCH_ALL_PAGE_SIZE,
      filter: filter.id,
    },
    { enabled: needle !== '' },
  )
  if (needle === '' || query.data === undefined) return null
  const matches = query.data.candidates.filter((c) =>
    fuzzyMatch(needle, candidateSearchText(c)),
  ).length
  // Only when the other list has MORE than what is on screen: the same hits twice is not news.
  if (matches <= shownHere) return null
  return (
    <div className="shrink-0" data-testid={`adopt-other-filter-${filter.id}`}>
      <Button
        variant="outline"
        size="sm"
        onClick={() => onOpen(filter.id)}
        title={t('integrations.adoptDevicesModal.matchesElsewhereHint', {
          defaultValue: 'Show them with the same search',
        })}
      >
        {t('integrations.adoptDevicesModal.matchesElsewhere', {
          defaultValue_one: '{{count}} match in {{filter}}',
          defaultValue_other: '{{count}} matches in {{filter}}',
          count: matches,
          filter: filter.label,
        })}
        <ArrowRight className="h-3.5 w-3.5" />
      </Button>
    </div>
  )
}
