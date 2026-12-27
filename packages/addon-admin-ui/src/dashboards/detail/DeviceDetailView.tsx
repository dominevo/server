/**
 * A device as the hub shows it to the person who asks: its state, its readings and what they may do.
 * The same in the sheet a press opens and in the cell of the large card.
 */
import type { DeviceDetail, DeviceTile, HeroTone } from '@dominevo/types'
import { Badge, type BadgeProps, Button, Skeleton } from '@dominevo/ui-library'
import {
  ChartLine,
  CircleHelp,
  CircleSlash,
  CloudOff,
  type LucideIcon,
  RefreshCw,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CameraPicture } from '../widgets/CameraWidget'
import { NotReadLink, UNKNOWN_ICON } from '../widgets/TileCard'
import { IconTile, toneClass, useIcon } from '../widgets/TileFrame'
import { mainAction } from '../widgets/tile-controls'
import { type CommandEffects, type TileCommands, useCommands } from '../widgets/use-tile-commands'
import { DetailControlPart } from './DetailControls'
import { DetailGroup } from './DetailGroup'
import { DetailHistory } from './DetailHistory'
import { DetailOscillation } from './DetailOscillation'
import { drawnDevice, useDeviceDetail } from './use-device-detail'

const BADGE_OF: Readonly<Record<HeroTone, BadgeProps['variant']>> = {
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  info: 'info',
  heat: 'heat',
  primary: 'primary',
  muted: 'neutral',
}

interface HeadProps {
  readonly icon: LucideIcon
  readonly iconClass: string
  readonly name: string
  readonly nameHidden: boolean
  readonly line: ReactNode
}

function Head({ icon, iconClass, name, nameHidden, line }: HeadProps): ReactNode {
  return (
    <div data-detail-head className="flex min-w-0 items-center gap-2.5 pb-3">
      <IconTile icon={icon} className={iconClass} />
      <div className="min-w-0 flex-1">
        <p className={nameHidden ? 'sr-only' : 'truncate text-base font-semibold text-foreground'}>
          {name}
        </p>
        <p className="text-sm text-foreground-muted">{line}</p>
      </div>
    </div>
  )
}

interface PillProps {
  readonly icon: string | null
  readonly tone: HeroTone
  readonly children: ReactNode
}

function Pill({ icon, tone, children }: PillProps): ReactNode {
  const Icon = useIcon(icon ?? undefined)
  return (
    <Badge variant={BADGE_OF[tone]} className="gap-1">
      {icon !== null && <Icon className="size-3.5" aria-hidden />}
      {children}
    </Badge>
  )
}

function stateLine({ stateText, value }: DeviceTile): string {
  const said = [stateText.text, value?.text ?? ''].filter((text) => text !== '' && text !== '—')
  return [...new Set(said)].join(' · ')
}

/** The main action, when no row below offers the same. */
function MainAction({ detail, commands }: KnownProps & CommandsProps): ReactNode {
  const { t } = useTranslation()
  const main = mainAction(detail.tile)
  const Icon = useIcon(main?.icon)
  if (main === null) return null
  const offered = detail.rows.some(({ controls }) =>
    controls.some((one) => one.kind === 'action' && one.label.text === main.label.text),
  )
  if (offered) return null
  if (main.needsInput) {
    return (
      <p className="pb-3 text-sm text-foreground-muted">
        {t('dashboards.detail.needsInput', { action: main.label.text })}
      </p>
    )
  }
  return (
    <Button
      type="button"
      disabled={commands.blocked}
      className="mb-3 min-h-11 w-full"
      onClick={() =>
        void commands.ask({ command: main.command, label: main.label.text, confirm: main.confirm })
      }
    >
      <Icon className="size-4" aria-hidden />
      {main.label.text}
    </Button>
  )
}

interface KnownProps {
  readonly detail: DeviceDetail
}
interface CommandsProps {
  readonly commands: TileCommands
}

function Rows({ detail, commands }: KnownProps & CommandsProps): ReactNode {
  return (
    <>
      {detail.rows.map((row) => (
        <DetailGroup
          key={row.id}
          icon={row.icon}
          label={row.label?.text ?? null}
          status={row.status?.text}
        >
          {row.pills.map((pill, at) => (
            <Pill key={at} icon={pill.icon} tone={pill.tone}>
              {pill.text.text}
            </Pill>
          ))}
          {row.controls.map((control) => (
            <DetailControlPart
              key={control.id}
              control={control}
              tile={detail.tile}
              commands={commands}
            />
          ))}
        </DetailGroup>
      ))}
      {detail.oscillation?.map((axis) => (
        <DetailOscillation key={axis.axis} axis={axis} commands={commands} />
      ))}
    </>
  )
}

function Known(props: KnownProps & DeviceDetailViewProps & { readonly effects: CommandEffects }) {
  const { detail, effects, title, nameHidden = false, callerId, deviceId } = props
  const { t } = useTranslation()
  const { tile, badges } = detail
  // The head already says the value.
  const facts = detail.facts.filter(({ text }) => text.text !== tile.value?.text)
  const commands = useCommands(tile, effects)
  const icon = useIcon(tile.icon)
  const [history, setHistory] = useState(false)
  const offline = tile.state === 'offline'
  const unknown = tile.state === 'unknown'
  const lit = tile.lit === true && tile.tone !== 'muted'
  // A device that cannot be reached takes no command; what it last said stays readable.
  const usable = offline ? { ...commands, blocked: true } : commands
  return (
    <>
      <Head
        icon={offline ? CloudOff : unknown ? CircleHelp : icon}
        iconClass={offline || unknown ? UNKNOWN_ICON : toneClass(tile.tone, lit)}
        name={title ?? tile.name}
        nameHidden={nameHidden}
        line={
          offline
            ? t('dashboards.tile.offline')
            : unknown
              ? t('dashboards.tile.unknown')
              : stateLine(tile)
        }
      />
      {tile.kind === 'camera' && (
        <div className="mb-3 aspect-video overflow-hidden rounded-xl">
          <CameraPicture
            deviceId={drawnDevice(tile, deviceId)}
            name={title ?? tile.name}
            // The head says it, above the picture: there the button that closes stays readable.
            nameHidden
            state={tile.state}
            connected={effects.connected}
          />
        </div>
      )}
      {(commands.problem !== null || !commands.connected) && (
        <p role="status" className="pb-3 text-sm text-danger">
          {commands.problem ?? t('dashboards.detail.away')}
        </p>
      )}
      <MainAction detail={detail} commands={usable} />
      {facts.length + badges.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pb-3">
          {facts.map((fact) => (
            <Pill key={`fact-${fact.id}`} icon={fact.icon} tone={fact.tone}>
              {fact.text.text}
            </Pill>
          ))}
          {badges.map((badge) => (
            <Pill key={`badge-${badge.id}`} icon={badge.icon} tone={badge.tone}>
              {badge.label.text}
            </Pill>
          ))}
        </div>
      )}
      <Rows detail={detail} commands={usable} />
      <div className="flex flex-col gap-3 border-t border-border pt-3">
        <Button
          type="button"
          variant="ghost"
          aria-expanded={history}
          className="min-h-11 self-start"
          onClick={() => setHistory((shown) => !shown)}
        >
          <ChartLine className="size-4" aria-hidden />
          {t('dashboards.detail.history')}
        </Button>
        {history && <DetailHistory callerId={callerId} deviceId={drawnDevice(tile, deviceId)} />}
      </div>
    </>
  )
}

export interface DeviceDetailViewProps {
  readonly callerId: string
  readonly deviceId: number
  /** The name the widget was given on the dashboard. */
  readonly title?: string | undefined
  readonly nameHidden?: boolean
}

export function DeviceDetailView(props: DeviceDetailViewProps): ReactNode {
  const { t } = useTranslation()
  const read = useDeviceDetail(props.callerId, props.deviceId)
  switch (read.status) {
    case 'ok':
      return <Known {...props} detail={read.detail} effects={read.effects} />
    case 'pending':
      return (
        <div role="status" aria-label={t('dashboards.detail.reading')} className="grid gap-3">
          <Skeleton className="h-9 w-2/3" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      )
    case 'failed':
      return (
        <Head
          icon={RefreshCw}
          iconClass={UNKNOWN_ICON}
          name={t('dashboards.tile.device')}
          nameHidden={false}
          line={<NotReadLink onPress={read.retry} />}
        />
      )
    case 'gone':
      // Never the name it was given: this person may not see the device.
      return (
        <Head
          icon={CircleSlash}
          iconClass={UNKNOWN_ICON}
          name={t('dashboards.tile.device')}
          nameHidden={false}
          line={t('dashboards.tile.unavailable')}
        />
      )
  }
}
