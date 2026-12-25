/** What can be added: the widgets of the page itself, then those of the installed addons. */
import { Button, cn } from '@dominevo/ui-library'
import { PanelTop, Puzzle, WandSparkles } from 'lucide-react'
import { type PointerEvent, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewWidgetOffer } from '../grid/GridCanvas'
import { IconTile } from '../widgets/TileFrame'
import { CatalogueRow, RING } from './CatalogueRow'
import { CatalogueSearch, useTextMatch } from './CatalogueSearch'
import { offersFor, sizeOf, type WidgetOffer } from './offers'
import { useAddonOffers } from './use-addon-offers'

/** The entry names this many addons, and says when there are more. */
const NAMED_ADDONS = 2

function useAddonsLine(): string {
  const { t } = useTranslation()
  const offers = useAddonOffers()
  const groups = offers.status === 'answered' ? offers.groups : []
  if (groups.length === 0) return t('dashboards.edit.addons.description')
  const names = groups
    .slice(0, NAMED_ADDONS)
    .map(({ name }) => name)
    .join(', ')
  return groups.length > NAMED_ADDONS ? t('dashboards.edit.addons.andOthers', { names }) : names
}

export interface CatalogueProps {
  readonly isAdmin: boolean
  readonly onPickOffer: (offer: WidgetOffer) => void
  readonly onPickRoom: () => void
  readonly onAddSection: () => void
  /** Shows the list of the addons in the place of this one. */
  readonly onOpenAddons: () => void
  /** Only where the page is seen beside the catalogue. */
  readonly onGrab?: ((event: PointerEvent<HTMLElement>, offer: NewWidgetOffer) => void) | undefined
}

export function Catalogue(props: CatalogueProps): ReactNode {
  const { isAdmin, onPickOffer, onPickRoom, onAddSection, onOpenAddons, onGrab } = props
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const matches = useTextMatch(query)

  const room = [t('dashboards.edit.room.title'), t('dashboards.edit.room.description')] as const
  const heading = [
    t('dashboards.edit.sectionHeader.title'),
    t('dashboards.edit.sectionHeader.description'),
  ] as const
  const addons = [t('dashboards.edit.addons.title'), useAddonsLine()] as const
  const offers = offersFor(isAdmin).map((offer) => ({
    offer,
    title: t(`dashboards.edit.offer.${offer.id}.title`),
    description: t(`dashboards.edit.offer.${offer.id}.description`),
  }))
  const shown = offers.filter(({ title, description }) => matches(title, description))
  const nothing =
    shown.length === 0 && !matches(...room) && !matches(...heading) && !matches(...addons)

  return (
    <div className="flex flex-col gap-3">
      <CatalogueSearch value={query} onChange={setQuery} />
      {matches(...room) && (
        <Button
          type="button"
          variant="unstyled"
          onClick={onPickRoom}
          className={cn(
            'flex w-full cursor-pointer items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3 text-left transition-colors hover:bg-primary/15',
            RING,
          )}
        >
          <IconTile icon={WandSparkles} className="bg-primary text-primary-foreground" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-foreground">{room[0]}</span>
            <span className="mt-0.5 block text-xs text-foreground-muted">{room[1]}</span>
          </span>
        </Button>
      )}
      <ul>
        {shown.map(({ offer, title, description }) => (
          <CatalogueRow
            key={offer.id}
            icon={offer.icon}
            title={title}
            subtitle={description}
            onPress={() => onPickOffer(offer)}
            onGrab={
              onGrab &&
              ((event) => onGrab(event, { offer: offer.id, label: title, size: sizeOf(offer) }))
            }
          />
        ))}
        {matches(...heading) && (
          <CatalogueRow
            icon={PanelTop}
            title={heading[0]}
            subtitle={heading[1]}
            onPress={onAddSection}
          />
        )}
        {matches(...addons) && (
          <CatalogueRow
            icon={Puzzle}
            title={addons[0]}
            subtitle={addons[1]}
            onPress={onOpenAddons}
          />
        )}
      </ul>
      {nothing && (
        <p role="status" className="py-3 text-sm text-foreground-muted">
          {t('dashboards.edit.noMatches')}
        </p>
      )}
    </div>
  )
}
