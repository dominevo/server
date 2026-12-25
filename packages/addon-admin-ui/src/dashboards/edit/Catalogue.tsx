/** What can be added: a column beside the page on a wide one, a sheet elsewhere. */
import { Button, cn, Input } from '@dominevo/ui-library'
import {
  ChevronRight,
  GripVertical,
  type LucideIcon,
  PanelTop,
  Search,
  WandSparkles,
} from 'lucide-react'
import { type PointerEvent, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewWidgetOffer } from '../grid/GridCanvas'
import { CORE_WIDGETS } from '../widgets/registry'
import { IconTile } from '../widgets/TileFrame'
import { offersFor, type WidgetOffer } from './offers'

const RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary'

interface RowProps {
  readonly icon: LucideIcon
  readonly title: string
  readonly subtitle: string
  readonly onPress: () => void
  /** The row can be dragged onto the page by its grip. */
  readonly onGrab?: ((event: PointerEvent<HTMLElement>) => void) | undefined
}

function Row({ icon, title, subtitle, onPress, onGrab }: RowProps): ReactNode {
  return (
    <li className="flex items-center border-b border-border last:border-b-0">
      <Button
        type="button"
        variant="unstyled"
        onClick={onPress}
        // A mouse has nothing to scroll here, so the whole row is its grip.
        onPointerDown={(event) => event.pointerType === 'mouse' && onGrab?.(event)}
        className={cn(
          'flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg py-2.5 text-left',
          RING,
        )}
      >
        <IconTile icon={icon} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-foreground">{title}</span>
          <span className="mt-0.5 block text-xs text-foreground-muted">{subtitle}</span>
        </span>
        {!onGrab && <ChevronRight className="size-4 shrink-0 text-foreground-subtle" aria-hidden />}
      </Button>
      {onGrab && (
        <span
          aria-hidden
          data-offer-grip=""
          onPointerDown={onGrab}
          className="grid h-10 w-7 shrink-0 cursor-grab touch-none place-items-center text-foreground-subtle"
        >
          <GripVertical className="size-4" />
        </span>
      )}
    </li>
  )
}

export interface CatalogueProps {
  readonly isAdmin: boolean
  readonly onPickOffer: (offer: WidgetOffer) => void
  readonly onPickRoom: () => void
  readonly onAddSection: () => void
  /** Only where the page is seen beside the catalogue. */
  readonly onGrab?: (event: PointerEvent<HTMLElement>, offer: NewWidgetOffer) => void
}

export function Catalogue(props: CatalogueProps): ReactNode {
  const { isAdmin, onPickOffer, onPickRoom, onAddSection, onGrab } = props
  const { t, i18n } = useTranslation()
  const [query, setQuery] = useState('')
  const wanted = query.trim().toLocaleLowerCase(i18n.language)
  const matches = (...texts: readonly string[]): boolean =>
    texts.some((text) => text.toLocaleLowerCase(i18n.language).includes(wanted))

  const room = [t('dashboards.edit.room.title'), t('dashboards.edit.room.description')] as const
  const heading = [
    t('dashboards.edit.sectionHeader.title'),
    t('dashboards.edit.sectionHeader.description'),
  ] as const
  const offers = offersFor(isAdmin).map((offer) => ({
    offer,
    title: t(`dashboards.edit.offer.${offer.id}.title`),
    description: t(`dashboards.edit.offer.${offer.id}.description`),
  }))
  const shown = offers.filter(({ title, description }) => matches(title, description))
  const nothing = shown.length === 0 && !matches(...room) && !matches(...heading)

  return (
    <div className="flex flex-col gap-3">
      <Input
        type="search"
        searchHotkey={false}
        aria-label={t('dashboards.edit.search')}
        placeholder={t('dashboards.edit.search')}
        leftSlot={<Search className="size-4 text-foreground-subtle" aria-hidden />}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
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
          <Row
            key={offer.id}
            icon={offer.icon}
            title={title}
            subtitle={description}
            onPress={() => onPickOffer(offer)}
            onGrab={
              onGrab &&
              ((event) =>
                onGrab(event, {
                  offer: offer.id,
                  label: title,
                  size: CORE_WIDGETS[offer.id].defaultSize,
                }))
            }
          />
        ))}
        {matches(...heading) && (
          <Row icon={PanelTop} title={heading[0]} subtitle={heading[1]} onPress={onAddSection} />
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
