/** "From installed addons": the widgets addons bring, by addon, or why there is no list. */
import { Button, Skeleton } from '@dominevo/ui-library'
import { type PointerEvent, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewWidgetOffer } from '../grid/GridCanvas'
import { IconTile, useIcon } from '../widgets/TileFrame'
import { CatalogueRow } from './CatalogueRow'
import { CatalogueSearch, useTextMatch } from './CatalogueSearch'
import { addonOffer, type WidgetOffer } from './offers'
import { type AddonGroup, type ListedWidget, useAddonOffers } from './use-addon-offers'

/** Up to here the whole list is seen at once. */
const SEARCH_ABOVE = 6

/** For a widget that names no icon of its own. */
const NO_ICON = 'puzzle'

export interface AddonCatalogueProps {
  readonly onPickOffer: (offer: WidgetOffer) => void
  /** Only where the page is seen beside the catalogue. */
  readonly onGrab?: ((event: PointerEvent<HTMLElement>, offer: NewWidgetOffer) => void) | undefined
}

type WidgetRowProps = AddonCatalogueProps & { readonly listed: ListedWidget }

function WidgetRow({ listed, onPickOffer, onGrab }: WidgetRowProps): ReactNode {
  const { entry, needsUpdate } = listed
  const { t } = useTranslation()
  const icon = useIcon(entry.icon ?? NO_ICON)
  if (needsUpdate) {
    return (
      <li className="flex items-center gap-3 border-b border-border py-2.5 last:border-b-0">
        <span className="opacity-55">
          <IconTile icon={icon} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-foreground-muted">{entry.label}</span>
          <span className="mt-0.5 block text-xs text-warning">
            {t('dashboards.widget.needsUpdate')}
          </span>
        </span>
      </li>
    )
  }
  const offer = addonOffer(entry)
  return (
    <CatalogueRow
      icon={icon}
      title={entry.label}
      subtitle={entry.description}
      size={t(`dashboards.edit.addons.size.${entry.defaultSize}`)}
      onPress={() => onPickOffer(offer)}
      onGrab={
        onGrab &&
        ((event) => onGrab(event, { offer: offer.id, label: entry.label, size: offer.size }))
      }
    />
  )
}

type GroupListProps = AddonCatalogueProps & { readonly groups: readonly AddonGroup[] }

function GroupList({ groups, ...actions }: GroupListProps): ReactNode {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const matches = useTextMatch(query)
  const count = groups.reduce((sum, { widgets }) => sum + widgets.length, 0)
  const shown = groups.flatMap((group) => {
    const widgets = group.widgets.filter(({ entry }) =>
      matches(entry.label, entry.description ?? '', group.name),
    )
    return widgets.length > 0 ? [{ ...group, widgets }] : []
  })
  if (count === 0) {
    return <p className="text-sm text-foreground-muted">{t('dashboards.edit.addons.none')}</p>
  }
  return (
    <div className="flex flex-col gap-3">
      {count > SEARCH_ABOVE && <CatalogueSearch value={query} onChange={setQuery} />}
      {shown.map(({ addonId, name, widgets }) => (
        <section key={addonId} aria-label={name}>
          <h3 className="text-xs font-semibold text-foreground-muted">{name}</h3>
          <ul className="border-b border-border">
            {widgets.map((listed) => (
              <WidgetRow key={listed.entry.widgetId} listed={listed} {...actions} />
            ))}
          </ul>
        </section>
      ))}
      {shown.length === 0 && (
        <p role="status" className="py-3 text-sm text-foreground-muted">
          {t('dashboards.edit.noMatches')}
        </p>
      )}
    </div>
  )
}

export function AddonCatalogue(props: AddonCatalogueProps): ReactNode {
  const { t } = useTranslation()
  const offers = useAddonOffers()
  switch (offers.status) {
    case 'pending':
      return (
        <div role="status" aria-label={t('common.loading')} className="flex flex-col gap-1.5">
          <Skeleton className="h-11 rounded-lg" />
          <Skeleton className="h-11 rounded-lg" />
        </div>
      )
    case 'failed':
      return (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="text-sm text-foreground-muted">
            {t('dashboards.edit.addons.failed')}
          </p>
          <Button type="button" variant="outline" onClick={offers.retry}>
            {t('common.retry')}
          </Button>
        </div>
      )
    case 'answered':
      return <GroupList {...props} groups={offers.groups} />
  }
}
