/**
 * The quick chips of a page: one line that scrolls sideways, in the order they were stored. Nothing
 * is drawn, and no room taken, without chips. With a mouse the arrow goes on, and at the end back.
 */
import type { DeviceTile } from '@dominevo/types'
import {
  type DashboardDrawnChip,
  type DashboardPage,
  type DashboardWidget,
  dashboardChipsOf,
} from '@dominevo/types/client'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Button,
  IconButton,
} from '@dominevo/ui-library'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../../data/page-tiles'
import { type People, usePeopleRead } from '../../data/people'
import { type ChipFace, deviceChipFace } from '../../model/chip-face'
import { mainAction } from '../../model/tile-controls'
import { askAction } from '../../widgets/large/Pad'
import { homeCount, type Seen, seenOf } from '../../widgets/people/whereabouts'
import { WidgetTapsContext } from '../../widgets/Tap'
import { useTileCommands } from '../../widgets/use-tile-commands'
import { ChipPill } from './ChipPill'
import { type ChipBatteries, useChipBatteries } from './use-chip-batteries'

/** A press held this long opens the details, whatever a press runs. */
const HOLD_MS = 500

interface ChipButtonProps {
  readonly id: string
  readonly face: ChipFace
  /** What a press does, in words. */
  readonly does: string
  readonly mark?: string | undefined
  readonly busy?: boolean
  readonly stale: boolean
  readonly disabled?: boolean
  readonly onPress: () => void
  /** Held. */
  readonly onOpen: () => void
}

function ChipButton(props: ChipButtonProps): ReactNode {
  const { id, face, does, mark, busy, stale, disabled, onPress, onOpen } = props
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const held = useRef(false)
  const lift = (): void => clearTimeout(timer.current)
  useEffect(() => lift, [])
  return (
    <Button
      type="button"
      variant="unstyled"
      data-testid={`chip-${id}`}
      data-alert={face.alert}
      aria-label={[face.title, face.value, does].join(', ')}
      aria-busy={busy === true}
      disabled={disabled}
      className="flex h-11 shrink-0 items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary"
      onPointerDown={() => {
        held.current = false
        timer.current = setTimeout(() => {
          held.current = true
          onOpen()
        }, HOLD_MS)
      }}
      onPointerUp={lift}
      onPointerLeave={lift}
      onPointerCancel={lift}
      onClick={() => {
        // The lift of a press that was held is not one more press.
        if (held.current) held.current = false
        else onPress()
      }}
    >
      <ChipPill face={face} mark={mark} busy={busy === true} stale={stale} />
    </Button>
  )
}

interface DeviceChipProps {
  readonly chip: DashboardDrawnChip
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly batteries: ChipBatteries
  readonly stale: boolean
}

function DeviceChip({ chip, deviceId, tile, batteries, stale }: DeviceChipProps): ReactNode {
  const { t, i18n } = useTranslation()
  const commands = useTileCommands(deviceId, tile)
  const read = deviceChipFace(chip, tile, batteries.of(deviceId), {
    language: i18n.language,
    unknown: t('dashboards.tile.unknown'),
    offline: t('dashboards.tile.offline'),
  })
  if (read === null || read === 'wait') return null
  const known = tile.state !== 'offline' && tile.state !== 'unknown'
  const action = chip.tap === 'action' && known && !stale ? mainAction(tile) : null
  // A code is typed in the details, never carried by a press.
  const runs = action !== null && action.needsInput !== true && tile.primary?.needsInput !== true
  const failed = commands.problem !== null
  const face: ChipFace = failed
    ? { ...read, value: t('dashboards.chips.notRun'), alert: 'warning' }
    : read
  return (
    <ChipButton
      id={chip.id}
      face={face}
      does={runs ? action.label.text : t('dashboards.chips.opensDetails')}
      mark={runs ? action.icon : undefined}
      busy={runs && commands.blocked && commands.connected}
      stale={stale}
      onPress={() => {
        if (!runs) commands.openDevice()
        // One command at a time, as on a tile. It is not disabled: held, it still opens the details.
        else if (!commands.blocked) askAction(commands, tile, action)
      }}
      onOpen={commands.openDevice}
    />
  )
}

interface PeopleChipProps {
  readonly chip: DashboardDrawnChip
  readonly household: DashboardWidget
  readonly people: People
  readonly stale: boolean
}

function PeopleChip({ chip, household, people, stale }: PeopleChipProps): ReactNode {
  const { t } = useTranslation()
  const tiles = usePageTilesContext()
  const taps = useContext(WidgetTapsContext)
  const [listed, setListed] = useState(false)
  const read = people.readOf(household)
  if (read.status !== 'ok') return null
  const seen = seenOf(read.people, tiles.tileOf, read.home)
  if (seen.status !== 'ok' || seen.seen.length === 0) return null
  const count = homeCount(seen.seen, read.home.isKnown)
  const title = t('dashboards.chips.people')
  const face: ChipFace = {
    icon: 'users',
    tone: count !== null && count > 0 ? 'success' : 'muted',
    name: chip.nameHidden ? null : title,
    title,
    value: count === null ? t('dashboards.tile.unknown') : t('dashboards.chips.home', { count }),
  }
  const open = ({ deviceId }: Seen): void => {
    setListed(false)
    taps?.openDevice(deviceId)
  }
  const press = (): void => {
    const [first, ...others] = seen.seen
    if (first && others.length === 0) open(first)
    else setListed(true)
  }
  return (
    <>
      <ChipButton
        id={chip.id}
        face={face}
        does={t('dashboards.chips.opensDetails')}
        stale={stale || people.stale}
        onPress={press}
        onOpen={press}
      />
      {listed && (
        <Dialog open onOpenChange={(next) => !next && setListed(false)}>
          <DialogContent width="sm" placement="sheet-on-mobile">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <ul className="flex flex-col gap-1">
                {seen.seen.map((one) => (
                  <li key={one.key}>
                    <Button
                      type="button"
                      variant="unstyled"
                      className="flex min-h-11 w-full items-center rounded-lg px-3 text-left text-sm font-semibold text-foreground hover:bg-surface-hover"
                      onClick={() => open(one)}
                    >
                      {one.name}
                    </Button>
                  </li>
                ))}
              </ul>
            </DialogBody>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

interface Scrolled {
  readonly ref: (node: HTMLDivElement | null) => void
  readonly more: boolean
  readonly atEnd: boolean
  readonly go: () => void
}

/** Whether the line has more than is seen, and whether it stands at its end. */
function useScrolled(): Scrolled {
  const [line, setLine] = useState<HTMLDivElement | null>(null)
  const [state, setState] = useState({ more: false, atEnd: false })
  const measure = useCallback(() => {
    if (!line) return
    const more = line.scrollWidth > line.clientWidth + 1
    const atEnd = line.scrollLeft + line.clientWidth >= line.scrollWidth - 1
    setState((old) => (old.more === more && old.atEnd === atEnd ? old : { more, atEnd }))
  }, [line])
  useEffect(() => {
    if (!line) return
    measure()
    line.addEventListener('scroll', measure, { passive: true })
    const watched = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    watched?.observe(line)
    for (const child of line.children) watched?.observe(child)
    return () => {
      line.removeEventListener('scroll', measure)
      watched?.disconnect()
    }
  }, [line, measure])
  const go = (): void => {
    if (!line) return
    if (state.atEnd) line.scrollTo({ left: 0, behavior: 'smooth' })
    else line.scrollBy({ left: line.clientWidth * 0.8, behavior: 'smooth' })
  }
  return { ref: setLine, more: state.more, atEnd: state.atEnd, go }
}

export interface ChipStripProps {
  readonly callerId: string
  readonly page: DashboardPage
}

export function ChipStrip({ callerId, page }: ChipStripProps): ReactNode {
  const { t } = useTranslation()
  const tiles = usePageTilesContext()
  const chips = useMemo(() => dashboardChipsOf(page), [page])
  // Who is of the house is read as the people widget reads it.
  const households = useMemo(
    () =>
      chips
        .filter((chip) => chip.source === 'people')
        .map(
          (chip): DashboardWidget => ({
            id: chip.id,
            source: 'core',
            widgetId: 'people',
            devices: [...chip.devices],
            config: {},
          }),
        ),
    [chips],
  )
  const people = usePeopleRead(callerId, households)
  const charged = useMemo(
    () =>
      chips
        // The people of a house are many, and their chip says who is home, never a charge.
        .filter((chip) => chip.source === 'device' && chip.show === 'battery')
        .flatMap((chip) => chip.devices),
    [chips],
  )
  const batteries = useChipBatteries(callerId, charged)
  const { ref, more, atEnd, go } = useScrolled()
  if (chips.length === 0) return null
  const stale = tiles.stale || batteries.stale
  return (
    <div className="mb-3 flex items-center gap-1">
      <div
        ref={ref}
        role="group"
        aria-label={t('dashboards.chips.label')}
        data-testid="chip-strip"
        className="flex min-w-0 flex-1 gap-2 overflow-x-auto scrollbar-none"
      >
        {chips.map((chip) => {
          if (chip.source === 'people') {
            const household = households.find((one) => one.id === chip.id)
            return household ? (
              <PeopleChip
                key={chip.id}
                chip={chip}
                household={household}
                people={people}
                stale={stale}
              />
            ) : null
          }
          const [deviceId] = chip.devices
          const read = deviceId === undefined ? undefined : tiles.tileOf(deviceId)
          return read?.status === 'ok' && deviceId !== undefined ? (
            <DeviceChip
              key={chip.id}
              chip={chip}
              deviceId={deviceId}
              tile={read.tile}
              batteries={batteries}
              stale={stale}
            />
          ) : null
        })}
      </div>
      {more && (
        <IconButton
          type="button"
          variant="ghost"
          icon={atEnd ? ChevronLeft : ChevronRight}
          aria-label={t(atEnd ? 'dashboards.chips.back' : 'dashboards.chips.forward')}
          onClick={go}
        />
      )}
    </div>
  )
}
