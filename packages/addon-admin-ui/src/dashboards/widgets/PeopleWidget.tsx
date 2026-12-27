/** Who is at home: a circle for each person, how many there are, and where the others are. */
import { PresenceStatusSchema } from '@dominevo/types'
import { Button, cn, useTrpcClient } from '@dominevo/ui-library'
import { RefreshCw, Users } from 'lucide-react'
import { type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { useFollowed } from '../data/followed'
import { usePageTilesContext } from '../data/page-tiles'
import { useDeviceStatus } from '../data/use-device-status'
import { homeCount, type Seen, seenOf } from './people/whereabouts'
import { WidgetTapsContext } from './Tap'
import { MissingTile, NotReadLink, Waiting } from './TileCard'
import { useSeenNow } from './use-seen-now'
import { type SizedWidgetProps, textSetting } from './widget-props'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
/** Sooner than this it is not told apart from a device that writes the time of every read. */
const LEAST_SINCE_MS = 5 * MINUTE_MS

/** "3 hours". */
function lasting(ms: number, language: string): string {
  const [value, unit] =
    ms >= DAY_MS
      ? ([ms / DAY_MS, 'day'] as const)
      : ms >= HOUR_MS
        ? ([ms / HOUR_MS, 'hour'] as const)
        : ([ms / MINUTE_MS, 'minute'] as const)
  return new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).format(
    Math.floor(value),
  )
}

/** Where one person is, in words; `null` for who is at home. */
function useWhereText(): (seen: Seen) => string | null {
  const { t } = useTranslation()
  return ({ name, where }) => {
    switch (where.at) {
      case 'home':
        return null
      case 'away':
        return t('dashboards.people.out', { name })
      case 'place':
        return t('dashboards.people.at', { name, place: where.place })
      case 'unknown':
        return t('dashboards.people.unknown', { name })
    }
  }
}

const RING: Readonly<Record<Seen['where']['at'], string>> = {
  home: 'ring-2 ring-inset ring-success text-foreground',
  place: 'text-foreground-muted',
  away: 'text-foreground-muted',
  unknown: 'border border-dashed border-foreground-subtle text-foreground-subtle',
}

const initialOf = (name: string): string => ([...name.trim()][0] ?? '?').toLocaleUpperCase()

function PersonCircle({ person }: { readonly person: Seen }): ReactNode {
  const { t } = useTranslation()
  const taps = useContext(WidgetTapsContext)
  const { name, where, deviceId } = person
  const said = useWhereText()(person) ?? t('dashboards.people.home', { name })
  return (
    <li className="shrink-0">
      <Button
        type="button"
        variant="unstyled"
        aria-label={said}
        title={said}
        data-at={where.at}
        disabled={taps === null}
        onClick={() => taps?.openDevice(deviceId)}
        className={cn(
          'grid size-11 cursor-pointer place-items-center rounded-full bg-surface-hover text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-default',
          RING[where.at],
        )}
      >
        {initialOf(name)}
      </Button>
    </li>
  )
}

/** Since when somebody is out, where their device keeps it. */
function OutSince({ person, deviceId }: OutSinceProps): ReactNode {
  const { t, i18n } = useTranslation()
  const client = useTrpcClient()
  const now = useSeenNow()
  const status = useDeviceStatus({
    cap: 'presence',
    deviceId,
    read: (input) => client.presence.getStatus.query(input),
    schema: PresenceStatusSchema,
  })
  const known = status.status === 'ok' ? status.data : null
  const { name } = person
  const lasted = known && known.lastChangedAt > 0 ? now - known.lastChangedAt : 0
  if (known?.state !== 'not_home' || lasted < LEAST_SINCE_MS) {
    return t('dashboards.people.out', { name })
  }
  return t('dashboards.people.outFor', { name, time: lasting(lasted, i18n.language) })
}

interface OutSinceProps {
  readonly person: Seen
  readonly deviceId: number
}

function Elsewhere({ people }: { readonly people: readonly Seen[] }): ReactNode {
  const whereText = useWhereText()
  return people.map((person, i) => (
    <span key={person.key}>
      {i > 0 && ', '}
      {person.where.at === 'away' && person.saysSince !== null ? (
        <OutSince person={person} deviceId={person.saysSince} />
      ) : (
        whereText(person)
      )}
    </span>
  ))
}

export function PeopleWidget({ widget }: SizedWidgetProps): ReactNode {
  const { t } = useTranslation()
  const { people } = useFollowed()
  const { tileOf, reload } = usePageTilesContext()
  const read = people.readOf(widget)
  const name = textSetting(widget, 'title') ?? t('dashboards.widget.people')
  const notRead = (retry: () => void): ReactNode => (
    <MissingTile icon={RefreshCw} name={name} line={<NotReadLink onPress={retry} />} />
  )
  if (read.status === 'pending') return <Waiting />
  if (read.status === 'failed') return notRead(people.reload)
  const { homePlace } = read
  const homeNames = homePlace === null ? ['home', t('dashboards.people.homeWord')] : [homePlace]
  const found = seenOf(read.people, tileOf, homeNames)
  if (found.status === 'pending') return <Waiting />
  if (found.status === 'failed') return notRead(reload)
  const { seen } = found
  if (seen.length === 0) {
    return <MissingTile icon={Users} name={name} line={t('dashboards.people.nobody')} />
  }
  const isHomeKnown =
    homePlace !== null || seen.some(({ where }) => where.at === 'home' && where.named)
  const count = homeCount(seen, isHomeKnown)
  // Whoever is not known goes first: a long line may be cut.
  const elsewhere = seen
    .filter(({ where }) => where.at !== 'home')
    .sort((a, b) => Number(b.where.at === 'unknown') - Number(a.where.at === 'unknown'))
  const headline =
    count === null
      ? t('dashboards.people.notKnown')
      : count === 0
        ? t('dashboards.people.none')
        : t('dashboards.people.count', { count })
  return (
    <section
      aria-label={name}
      className="flex h-full items-center gap-3 overflow-hidden bg-surface px-3"
    >
      <ul className="flex max-w-3/5 shrink-0 gap-2 overflow-x-auto">
        {seen.map((person) => (
          <PersonCircle key={person.key} person={person} />
        ))}
      </ul>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-semibold leading-4.5 text-foreground">{headline}</p>
        <p className="mt-0.5 line-clamp-2 text-xs leading-4 text-foreground-muted">
          <Elsewhere people={elsewhere} />
        </p>
      </div>
    </section>
  )
}
