/**
 * What needs a hand (planning#1667): low batteries, consumables, devices offline, one family or all
 * of them. The rows that fit under their title and no scrolling: the title opens the whole list, a
 * row its device. Not read is a dash and "not read", never a zero. An administrator marks a
 * consumable as replaced from the list, or from the full-width tile of one column: asked first, and
 * the row says "sent" until the device reports its new level.
 */
import {
  Button,
  cn,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  formatLocaleTime,
  useConfirmIfAvailable,
  useTrpcClient,
} from '@dominevo/ui-library'
import { Check } from 'lucide-react'
import { type ReactNode, useCallback, useContext, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { demoAttention, useDemo } from '../data/demo'
import { useAttention } from '../data/use-attention'
import {
  type AttentionFace,
  type AttentionRow,
  type AttentionSection,
  type AttentionTone,
  attentionFace,
  attentionSections,
  attentionShowOf,
  batteryPercentOf,
} from '../model/attention'
import { WidgetTapsContext } from './Tap'
import { IconTile, TONE_FILL, useIcon } from './TileFrame'
import { useMinute } from './use-minute'
import { type SizedWidgetProps, textSetting } from './widget-props'

const INK: Readonly<Record<AttentionTone, string>> = {
  warning: 'text-warning',
  danger: 'text-danger',
  success: 'text-success',
  neutral: 'text-foreground-muted',
}
const FILL: Readonly<Record<AttentionTone, string>> = {
  warning: TONE_FILL.warning,
  danger: TONE_FILL.danger,
  success: TONE_FILL.success,
  neutral: TONE_FILL.muted,
}
const PRESS =
  'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-default'

interface CircleProps {
  readonly icon: string
  readonly tone: AttentionTone
}

function Circle({ icon, tone }: CircleProps): ReactNode {
  const drawn = useIcon(icon)
  // Nothing wrong is a check, whatever the family.
  return <IconTile icon={tone === 'success' ? Check : drawn} className={FILL[tone]} />
}

function HeadIcon({ icon }: { readonly icon: string }): ReactNode {
  const Drawn = useIcon(icon)
  return <Drawn className="size-4 shrink-0" aria-hidden />
}

type Replace = (row: AttentionRow) => void

interface RowLineProps {
  readonly row: AttentionRow
  readonly places: boolean
  readonly onDevice: ((deviceId: number) => void) | undefined
  /** Absent where nothing may be marked. */
  readonly onReplace: Replace | undefined
  /** Another row of the list has the check: this one keeps its room, so the values stay in one column. */
  readonly checkRoom: boolean
}

function RowLine({ row, places, onDevice, onReplace, checkRoom }: RowLineProps): ReactNode {
  const { t } = useTranslation()
  const under = row.item !== null ? row.name : row.place
  const item = row.item
  return (
    <div className="flex min-h-0 min-w-0 flex-1 items-stretch">
      <Button
        type="button"
        variant="unstyled"
        disabled={onDevice === undefined}
        onClick={() => onDevice?.(row.deviceId)}
        aria-label={`${item?.name ?? row.name}, ${row.value}`}
        className={cn('flex min-h-0 min-w-0 flex-1 items-center gap-2 text-left text-sm', PRESS)}
      >
        <span className="truncate font-semibold text-foreground">{item?.name ?? row.name}</span>
        {places && under !== null && (
          <span className="truncate text-xs text-foreground-muted">{under}</span>
        )}
        <span className={cn('ml-auto shrink-0 font-semibold tabular-nums', INK[row.tone])}>
          {row.value}
        </span>
      </Button>
      {onReplace !== undefined && row.replace === 'offered' && item !== null ? (
        <Button
          type="button"
          variant="unstyled"
          onClick={() => onReplace(row)}
          aria-label={t('dashboards.attention.replace.label', { item: item.name })}
          className={cn('group flex w-11 shrink-0 items-center justify-center', PRESS)}
        >
          <span className="flex size-6 items-center justify-center rounded-full bg-surface-hover text-foreground group-hover:bg-border">
            <Check className="size-3.5" aria-hidden />
          </span>
        </Button>
      ) : (
        checkRoom && <span className="w-11 shrink-0" />
      )}
    </div>
  )
}

const pairs = (rows: readonly AttentionRow[], columns: number): readonly AttentionRow[][] =>
  rows.reduce<AttentionRow[][]>((lines, row, i) => {
    if (i % columns === 0) lines.push([row])
    else lines[lines.length - 1]?.push(row)
    return lines
  }, [])

interface SectionProps {
  readonly section: AttentionSection
  readonly columns: number
  readonly places: boolean
  /** The room of the message, in lines, where the tile has one section. */
  readonly alone: boolean
  readonly onList: (() => void) | undefined
  readonly onDevice: ((deviceId: number) => void) | undefined
  readonly onReplace: Replace | undefined
  /** A line parts it from the family above. */
  readonly parted: boolean
}

function Section(props: SectionProps): ReactNode {
  const { section, columns, places, alone, onList, onDevice, onReplace, parted } = props
  const { t } = useTranslation()
  const checks = onReplace !== undefined && section.rows.some((row) => row.replace === 'offered')
  return (
    <>
      <Button
        type="button"
        variant="unstyled"
        disabled={onList === undefined}
        onClick={onList}
        aria-label={`${section.title}, ${section.count}, ${t('dashboards.attention.openList')}`}
        className={cn(
          'flex min-h-0 flex-1 items-center gap-2 text-sm text-foreground-muted',
          parted && 'border-t border-border',
          PRESS,
        )}
      >
        <HeadIcon icon={section.icon} />
        <span className="min-w-0 flex-1 truncate text-left font-medium">{section.title}</span>
        <span className={cn('text-base font-semibold tabular-nums', INK[section.tone])}>
          {section.count}
        </span>
      </Button>
      {pairs(section.rows, columns).map((line) => (
        <div key={line[0]?.key} className="flex min-h-0 flex-1 items-stretch gap-4">
          {line.map((row) => (
            <RowLine
              key={row.key}
              row={row}
              places={places}
              onDevice={onDevice}
              onReplace={onReplace}
              checkRoom={checks}
            />
          ))}
          {line.length < columns && <span className="flex-1" />}
        </div>
      ))}
      {section.message !== null && section.rows.length === 0 && (
        <p
          className={cn(
            'flex min-h-0 items-center justify-center gap-2 text-center text-sm font-medium',
            alone ? 'flex-[4]' : 'flex-1',
            section.message.good ? 'text-success' : 'text-foreground-muted',
          )}
        >
          {section.message.good && <Check className="size-4 shrink-0" aria-hidden />}
          {section.message.text}
        </p>
      )}
      {section.note !== null && (
        <p className="flex min-h-0 flex-1 items-center truncate text-xs text-foreground-muted">
          {section.note}
        </p>
      )}
    </>
  )
}

interface FaceProps {
  readonly face: AttentionFace
  readonly onList: (() => void) | undefined
  readonly onDevice: ((deviceId: number) => void) | undefined
  readonly onReplace: Replace | undefined
}

function Face({ face, onList, onDevice, onReplace }: FaceProps): ReactNode {
  const { t } = useTranslation()
  const list = t('dashboards.attention.openList')
  if (face.form !== 'counts' && face.form !== 'list') {
    const stacked = face.form === 'badge'
    return (
      <Button
        type="button"
        variant="unstyled"
        disabled={onList === undefined}
        onClick={onList}
        aria-label={`${face.name}, ${face.line}, ${list}`}
        className={cn(
          'flex h-full w-full items-center gap-2.5 bg-surface p-3',
          stacked && 'flex-col justify-center gap-1 text-center',
          PRESS,
        )}
      >
        <Circle icon={face.icon} tone={face.tone} />
        <span className={cn('min-w-0', !stacked && 'flex-1 text-left')}>
          <span className="block truncate text-sm font-semibold text-foreground">{face.name}</span>
          <span
            className={cn(
              'block truncate text-xs',
              stacked ? INK[face.tone] : 'text-foreground-muted',
            )}
          >
            {face.line}
          </span>
        </span>
      </Button>
    )
  }
  if (face.form === 'counts') {
    return (
      <Button
        type="button"
        variant="unstyled"
        disabled={onList === undefined}
        onClick={onList}
        aria-label={`${face.counts.map(({ count, label }) => `${count} ${label}`).join(', ')}, ${list}`}
        className={cn('flex h-full w-full items-center gap-3 bg-surface px-4', PRESS)}
      >
        {face.counts.map(({ family, icon, count, label, tone }) => (
          <span key={family} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
            <Circle icon={icon} tone={tone} />
            <span className="min-w-0">
              <span className={cn('block text-base font-semibold tabular-nums', INK[tone])}>
                {count}
              </span>
              <span className="block truncate text-xs text-foreground-muted">{label}</span>
            </span>
          </span>
        ))}
      </Button>
    )
  }
  return (
    <div className="flex h-full flex-col bg-surface px-4 py-2">
      {face.sections.map((section, i) => (
        <Section
          key={section.family}
          section={section}
          columns={face.columns}
          places={face.places}
          alone={face.sections.length === 1}
          onList={onList}
          onDevice={onDevice}
          onReplace={face.actions ? onReplace : undefined}
          parted={i > 0}
        />
      ))}
    </div>
  )
}

export function AttentionWidget({ widget, size }: SizedWidgetProps): ReactNode {
  const { t, i18n } = useTranslation()
  const taps = useContext(WidgetTapsContext)
  const now = useMinute()
  const show = attentionShowOf(widget.config['show'])
  const demo = useDemo()
  const {
    read: told,
    sent,
    unconfirmed,
    markSent,
    retry,
  } = useAttention(show, batteryPercentOf(widget.config['batteryPercent']), !demo)
  const [listed, setListed] = useState(false)
  const client = useTrpcClient()
  const confirm = useConfirmIfAvailable()
  const replace = useCallback(
    (row: AttentionRow) => {
      if (row.item === null || confirm === undefined) return
      const { key, name: item } = row.item
      void confirm({
        title: t('dashboards.attention.replace.title', { item }),
        message: t('dashboards.attention.replace.message', { item, device: row.name }),
        confirmLabel: t('dashboards.attention.replace.confirm'),
        // The question stays open until the hub answered: a no is said there, and the row stays as it was.
        action: async () => {
          await client.consumables.reset.mutate({ deviceId: row.deviceId, key })
          markSent(row.key)
        },
      })
    },
    [client, confirm, t, markSent],
  )
  // Nothing is marked in the editor, where a widget is a picture of itself, nor where nobody can be asked.
  const onReplace = taps === null || confirm === undefined ? undefined : replace
  const sections = useMemo(() => {
    // The page's language with the region of the person's browser: their own clock.
    const clock = (at: number): string =>
      formatLocaleTime(at, { hour: '2-digit', minute: '2-digit' })
    const read = demo ? { status: 'ok' as const, answer: demoAttention(t, now) } : told
    return attentionSections(read, show, { say: t, now, clock, sent, unconfirmed })
  }, [demo, told, show, t, now, i18n.language, sent, unconfirmed])
  const face = attentionFace(sections, show, size, t)
  const title = textSetting(widget, 'title') ?? t(`dashboards.attention.${show}`)
  const openDevice = taps === null ? undefined : taps.openDevice
  const openList =
    taps === null
      ? undefined
      : () => {
          retry?.()
          setListed(true)
        }
  return (
    <>
      <Face face={face} onList={openList} onDevice={openDevice} onReplace={onReplace} />
      <Dialog open={listed} onOpenChange={setListed}>
        <DialogContent width="md" placement="sheet-on-mobile" scroll="body">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-1">
              {sections.map((section) => (
                <div key={section.family} className="flex flex-col [&>*]:min-h-11 [&>*]:flex-none">
                  <Section
                    section={section}
                    columns={1}
                    places
                    alone={false}
                    onList={undefined}
                    onDevice={(deviceId) => {
                      setListed(false)
                      openDevice?.(deviceId)
                    }}
                    onReplace={onReplace}
                    parted={false}
                  />
                </div>
              ))}
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  )
}
