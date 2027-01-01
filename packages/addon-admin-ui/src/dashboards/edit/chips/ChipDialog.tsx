/**
 * One quick chip, new or as it is: what it is of, what it shows, its name, and what a press does.
 * The chip is drawn as it will be while it is chosen; "Done" hands it to the draft of the page.
 */
import { DASHBOARD_CHIP_BOUNDS, type DashboardChip } from '@dominevo/types/client'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Switch,
  ViewSwitch,
} from '@dominevo/ui-library'
import { type FormEvent, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../../data/page-tiles'
import { mainAction } from '../../model/tile-controls'
import { ChipPill } from '../../view/chips/ChipPill'
import { OneDevicePicker } from '../OneDevicePicker'
import { PeopleField } from '../PeopleFields'
import {
  type ChipDraft,
  chipDraftOf,
  editedChipFace,
  isComplete,
  storedChip,
  tapOf,
} from './edited-chip'
import { useChipWords } from './use-chip-words'

export interface ChipDialogProps {
  readonly callerId: string
  /** The id it has, or will have. */
  readonly id: string
  /** `null`: a new one. */
  readonly start: DashboardChip | null
  /** Another device was picked: its tile is needed to draw it. */
  readonly onDevice: (deviceId: number) => void
  readonly onDone: (chip: DashboardChip) => void
  readonly onClose: () => void
}

export function ChipDialog(props: ChipDialogProps): ReactNode {
  const { callerId, id, start, onDevice, onDone, onClose } = props
  const { t } = useTranslation()
  const tiles = usePageTilesContext()
  const words = useChipWords()
  const [draft, setDraft] = useState<ChipDraft>(() => chipDraftOf(start))
  const set = (change: Partial<ChipDraft>): void => setDraft({ ...draft, ...change })
  const tileOf = (deviceId: number) => {
    const read = tiles.tileOf(deviceId)
    return read.status === 'ok' ? read.tile : null
  }
  const ofDevice = draft.source === 'device'
  const tile = draft.deviceId === undefined ? null : tileOf(draft.deviceId)
  const chip = storedChip(id, start, draft, tile)
  // A device with nothing to press has no choice to offer: a press opens it.
  const runs = ofDevice && tile !== null && mainAction(tile) !== null
  const heading = t(start ? 'dashboards.edit.chips.settings' : 'dashboards.edit.chips.new')
  const label = (key: string): string => t(`dashboards.edit.chips.${key}`)
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (isComplete(draft)) onDone(chip)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="md" placement="sheet-on-mobile" scroll="body">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{heading}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-4">
              <div
                role="img"
                aria-label={label('preview')}
                data-testid="chip-preview"
                className="flex min-h-16 items-center justify-center rounded-xl bg-background p-3"
              >
                {isComplete(draft) ? (
                  <ChipPill face={editedChipFace(chip, tileOf, words)} />
                ) : (
                  <p className="text-center text-xs text-foreground-muted">{label('empty')}</p>
                )}
              </div>
              <FormField label={label('source')}>
                <ViewSwitch
                  ariaLabel={label('source')}
                  fill
                  options={[
                    { id: 'device' as const, label: label('sourceDevice') },
                    { id: 'people' as const, label: label('sourcePeople') },
                  ]}
                  value={draft.source}
                  onChange={(source) => set({ source })}
                />
              </FormField>
              {ofDevice ? (
                <OneDevicePicker
                  callerId={callerId}
                  deviceId={draft.deviceId}
                  onPick={(deviceId) => {
                    set({ deviceId })
                    onDevice(deviceId)
                  }}
                />
              ) : (
                <PeopleField
                  value={draft.people}
                  onChange={(people) => set({ people })}
                  help={label('peopleHelp')}
                  most={DASHBOARD_CHIP_BOUNDS.devices}
                />
              )}
              {ofDevice && (
                <FormField label={label('show')}>
                  <ViewSwitch
                    ariaLabel={label('show')}
                    fill
                    options={[
                      { id: 'state' as const, label: label('showState') },
                      { id: 'battery' as const, label: label('showBattery') },
                    ]}
                    value={draft.show}
                    onChange={(show) => set({ show })}
                  />
                </FormField>
              )}
              <Switch
                checked={!draft.nameHidden}
                onCheckedChange={(shown) => set({ nameHidden: !shown })}
                label={label('name')}
                aria-label={label('name')}
              />
              {runs && (
                <FormField label={label('tap')}>
                  <ViewSwitch
                    ariaLabel={label('tap')}
                    fill
                    options={[
                      { id: 'action' as const, label: label('tapAction') },
                      { id: 'details' as const, label: label('tapDetails') },
                    ]}
                    value={tapOf(draft, tile)}
                    onChange={(tap) => set({ tap })}
                  />
                </FormField>
              )}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('dashboards.edit.cancel')}
            </Button>
            <Button type="submit" disabled={!isComplete(draft)}>
              {t(start ? 'dashboards.edit.done' : 'dashboards.edit.addDone')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
