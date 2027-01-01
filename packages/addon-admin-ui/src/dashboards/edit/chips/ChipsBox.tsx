/**
 * The quick chips of a page, in the editor: one line on top, as the page draws them. One is chosen
 * with a press, moved with the arrow keys or the two buttons, and has the actions of a widget. Every
 * change goes to the draft: nothing is stored before "Save".
 */
import { DASHBOARD_BOUNDS, chipOf, type DashboardChip } from '@dominevo/types/client'
import { Button, cn, IconButton } from '@dominevo/ui-library'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../../data/page-tiles'
import { newId } from '../../model/new-id'
import { ChipPill } from '../../view/chips/ChipPill'
import { WidgetActions } from '../WidgetActions'
import { copiedChip, editedChipFace, movedChip } from './edited-chip'
import { useChipWords } from './use-chip-words'

export interface ChipsBoxProps {
  readonly chips: readonly DashboardChip[]
  /** All of them, in the order they are drawn. */
  readonly onChange: (chips: readonly DashboardChip[]) => void
  /** `null`: a new one. */
  readonly onOpen: (chipId: string | null) => void
}

const MOST = DASHBOARD_BOUNDS.chipsPerPage
const STEPS: Readonly<Record<string, -1 | 1>> = { ArrowLeft: -1, ArrowRight: 1 }

/** The chip a key moved, and where it stands now. */
interface Moved {
  readonly id: string
  readonly place: number
}

export function ChipsBox({ chips, onChange, onOpen }: ChipsBoxProps): ReactNode {
  const { t } = useTranslation()
  const tiles = usePageTilesContext()
  const words = useChipWords()
  const [chosenId, choose] = useState<string | null>(null)
  const tileOf = (deviceId: number) => {
    const read = tiles.tileOf(deviceId)
    return read.status === 'ok' ? read.tile : null
  }
  const faces = chips.map((chip) => ({ chip, face: editedChipFace(chip, tileOf, words) }))
  const chosen = faces.find(({ chip }) => chip.id === chosenId)
  const full = chips.length >= MOST
  const move = (id: string, by: -1 | 1): void => onChange(movedChip(chips, id, by))
  const buttons = useRef(new Map<string, HTMLElement>())
  const [moved, setMoved] = useState<Moved | null>(null)
  const onKey = (id: string, event: KeyboardEvent): void => {
    const by = STEPS[event.key]
    if (by === undefined) return
    // The key moves the chip, not the line under it.
    event.preventDefault()
    const next = movedChip(chips, id, by)
    if (next === chips) return
    onChange(next)
    setMoved({ id, place: next.findIndex((chip) => chip.id === id) + 1 })
  }
  // A chip that changes place is put elsewhere in the page, and a browser may take the keyboard
  // from it: it is given back, and the chip is brought into view.
  useEffect(() => {
    if (!moved) return
    const button = buttons.current.get(moved.id)
    button?.focus()
    button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [moved])
  const movedFace = moved && faces.find(({ chip }) => chip.id === moved.id)?.face
  return (
    <section
      aria-label={t('dashboards.edit.chips.title')}
      data-testid="chips-box"
      className="mb-4 rounded-2xl border border-dashed border-border-strong p-3"
    >
      <div className="flex items-center gap-2">
        <p className="text-sm font-semibold text-foreground">{t('dashboards.edit.chips.title')}</p>
        <span className="text-xs tabular-nums text-foreground-muted">
          {t('dashboards.edit.chips.count', { count: chips.length, most: MOST })}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto"
          disabled={full}
          aria-label={t('dashboards.edit.chips.addLabel')}
          onClick={() => onOpen(null)}
        >
          <Plus className="size-4" aria-hidden />
          {t('dashboards.edit.chips.add')}
        </Button>
      </div>
      {chips.length === 0 ? (
        <p className="mt-1 text-xs text-foreground-muted">{t('dashboards.edit.chips.empty')}</p>
      ) : (
        <div className="mt-2 flex gap-2 overflow-x-auto pb-1 scrollbar-none">
          {faces.map(({ chip, face }) => (
            <Button
              key={chip.id}
              type="button"
              variant="unstyled"
              ref={(node: HTMLElement | null) => {
                if (node) buttons.current.set(chip.id, node)
                else buttons.current.delete(chip.id)
              }}
              data-testid={`edited-chip-${chip.id}`}
              aria-label={[face.title, face.value].filter((word) => word !== '').join(', ')}
              aria-pressed={chip.id === chosenId}
              onClick={() => choose(chip.id === chosenId ? null : chip.id)}
              onKeyDown={(event) => onKey(chip.id, event)}
              className={cn(
                'flex min-h-11 shrink-0 items-center rounded-full',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
              )}
            >
              <ChipPill face={face} selected={chip.id === chosenId} />
            </Button>
          ))}
        </div>
      )}
      <p role="status" className="sr-only">
        {moved && movedFace
          ? t('dashboards.edit.chips.moved', {
              name: movedFace.title,
              place: moved.place,
              count: chips.length,
            })
          : ''}
      </p>
      {chosen && (
        <div className="mt-2 flex items-center gap-1">
          <IconButton
            type="button"
            variant="ghost"
            icon={ChevronLeft}
            aria-label={t('dashboards.edit.chips.moveBack', { name: chosen.face.title })}
            disabled={chips[0]?.id === chosen.chip.id}
            onClick={() => move(chosen.chip.id, -1)}
          />
          <IconButton
            type="button"
            variant="ghost"
            icon={ChevronRight}
            aria-label={t('dashboards.edit.chips.moveForward', { name: chosen.face.title })}
            disabled={chips.at(-1)?.id === chosen.chip.id}
            onClick={() => move(chosen.chip.id, 1)}
          />
          <WidgetActions
            name={chosen.face.title}
            // One of a kind this version does not know has no settings here: it is kept, or deleted.
            onSettings={chipOf(chosen.chip) ? () => onOpen(chosen.chip.id) : undefined}
            onCopy={
              full
                ? undefined
                : () => {
                    const copyId = newId()
                    onChange(copiedChip(chips, chosen.chip.id, copyId))
                    choose(copyId)
                  }
            }
            onDelete={() => {
              choose(null)
              onChange(chips.filter(({ id }) => id !== chosen.chip.id))
            }}
          />
        </div>
      )}
    </section>
  )
}
