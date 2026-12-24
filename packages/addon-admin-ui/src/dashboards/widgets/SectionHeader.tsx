import type { DashboardSection } from '@dominevo/types/client'
import { Droplets, Lightbulb, type LucideIcon, Plug, Thermometer, UserRound } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../data/page-tiles'
import { type SectionFactKind, sectionFacts } from './section-facts'
import { useIcon } from './TileFrame'

const FACT_ICONS: Readonly<Record<SectionFactKind, LucideIcon>> = {
  temperature: Thermometer,
  humidity: Droplets,
  power: Plug,
  lights: Lightbulb,
  presence: UserRound,
}

export interface SectionHeaderProps {
  readonly section: DashboardSection
  readonly narrow: boolean
}

function SectionIcon({ name }: { readonly name: string }): ReactNode {
  const Icon = useIcon(name)
  return <Icon className="size-4.5 shrink-0 text-foreground-muted" aria-hidden />
}

export function SectionHeader({ section, narrow }: SectionHeaderProps): ReactNode {
  const { t, i18n } = useTranslation()
  const { tileOf } = usePageTilesContext()
  const tiles = section.widgets
    .flatMap((widget) => widget.devices)
    .map(tileOf)
    .flatMap((read) => (read.status === 'ok' ? [read.tile] : []))
  const facts = sectionFacts(tiles, narrow ? 2 : 3, (value) =>
    value.toLocaleString(i18n.language, { maximumFractionDigits: 1 }),
  )
  return (
    <div className="flex h-full min-w-0 items-center gap-2.5">
      <h2 className="flex min-w-0 flex-1 items-center gap-2.5 text-base font-bold leading-tight text-foreground">
        {section.icon !== undefined && <SectionIcon name={section.icon} />}
        <span className="truncate">{section.title}</span>
      </h2>
      <ul className="flex shrink-0 items-center gap-3 text-xs text-foreground-muted">
        {facts.map(({ kind, text }) => {
          const Icon = FACT_ICONS[kind]
          return (
            <li key={kind} className="flex items-center gap-1" title={t(`dashboards.fact.${kind}`)}>
              <Icon className="size-3.5" aria-hidden />
              <span className="sr-only">{t(`dashboards.fact.${kind}`)}</span>
              {text}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
