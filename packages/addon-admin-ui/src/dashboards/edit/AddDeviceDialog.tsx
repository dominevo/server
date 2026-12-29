/** How a device is put on the page: its style, with the widget as it will be. */
import type { DashboardWidget } from '@dominevo/types/client'
import {
  Button,
  DeviceValuePicker,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
} from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { type TileRead, usePageTilesContext, useTile } from '../data/page-tiles'
import { useReadsHistory } from '../data/use-history-offer'
import type { GridSize } from '../model/layout'
import { refitSize, type StyleScale } from '../model/size-scale'
import { type DrawnStyle, firstOf, offeredStyles } from '../model/style-sizes'
import { chosenSubjectOf, widgetInStyle } from '../widgets/style/style-subject'
import { useScaleOfTile } from '../widgets/style/use-widget-scale'
import { StyleDialogLayout } from './StyleDialogLayout'
import { StyleField } from './StyleField'
import { StylePreview } from './StylePreview'
import { SeriesField } from './SeriesField'
import { withSetting } from './widget-options'

/** The room held while nothing is known of the device: what most of them start at. */
const HELD: GridSize = { w: 2, h: 3 }

interface NotesProps {
  readonly read: TileRead
  readonly scale: StyleScale | null
  readonly drawnIn: DrawnStyle | null
  readonly size: GridSize
  readonly columns: number
  readonly onRetry: () => void
}

function Notes({ read, scale, drawnIn, size, columns, onRetry }: NotesProps): ReactNode {
  const { t } = useTranslation()
  if (read.status === 'failed') {
    return (
      <p role="status" className="flex items-center gap-2">
        {t('dashboards.tile.notRead')}
        <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
          {t('dashboards.retry')}
        </Button>
      </p>
    )
  }
  if (read.status === 'gone') return <p role="status">{t('dashboards.tile.unavailable')}</p>
  if (read.status === 'pending' || scale === null) return <p>{t('dashboards.style.soon')}</p>
  if (read.tile.state === 'offline')
    return (
      <p>
        {t(drawnIn === 'control' ? 'dashboards.style.offline' : 'dashboards.style.offlineSimple')}
      </p>
    )
  const cells = ({ w, h }: GridSize): string => t('dashboards.grid.cells', { w, h })
  const sizes = scale.sizes.filter(({ w }) => w <= columns)
  return (
    <p>
      <Trans
        i18nKey="dashboards.style.enters"
        values={{
          size: cells(size),
          from: cells(sizes[0] ?? size),
          to: cells(sizes.at(-1) ?? size),
        }}
        components={{ strong: <strong className="text-foreground" /> }}
      />
    </p>
  )
}

/** As high as a finger needs on a phone. */
const TOUCH = 'min-h-11 min-w-16 md:min-h-0 md:min-w-0'

export interface AddDeviceDialogProps {
  /** Who is asking: what is read belongs to them. */
  readonly callerId: string
  /** The hub gives what is on the card of a device to administrators only. */
  readonly isAdmin: boolean
  /** With its device, and without a style. */
  readonly widget: DashboardWidget
  /** The columns of the section it goes in. */
  readonly columns: number
  readonly cellPx: number | null
  readonly onDevice: (deviceId: number) => void
  readonly onDone: (widget: DashboardWidget, size: GridSize) => void
  readonly onClose: () => void
}

export function AddDeviceDialog(props: AddDeviceDialogProps): ReactNode {
  const { callerId, isAdmin, widget, columns, cellPx, onDevice, onDone, onClose } = props
  const { t } = useTranslation()
  const [deviceId] = widget.devices
  const { reload } = usePageTilesContext()
  const read = useTile(deviceId)
  const tile = read.status === 'ok' ? read.tile : null
  const title = tile?.name ?? t('dashboards.edit.offer.device-tile.title')
  const [picked, setPicked] = useState<DrawnStyle | null>(null)
  // A reading belongs to its device.
  const [series, setSeries] = useState('')
  const scaleOf = useScaleOfTile(tile ? [tile] : [])

  const subject = tile && chosenSubjectOf(widget, tile)
  const readsHistory = useReadsHistory(callerId, deviceId, tile, subject)
  const styles = subject && offeredStyles(subject, { readsHistory, readsCard: isAdmin })
  // A style chosen for one device stays for the next one, where that has it.
  const style = styles && (styles.find((one) => one === picked) ?? firstOf(subject, styles))
  const drawn = tile && style ? widgetInStyle(widget, tile, style) : null
  const styled = drawn && {
    ...drawn,
    config: withSetting(drawn.config, 'series', style === 'chart' ? series : ''),
  }
  const scale = tile && style && styled ? scaleOf(styled, tile, style) : null
  const size = scale ? refitSize(scale.sizes, scale.start, columns) : HELD
  const isKnown = read.status === 'failed' || read.status === 'gone'

  return (
    <Dialog open onOpenChange={(stays) => !stays && onClose()}>
      <DialogContent width="xl" placement="sheet-on-mobile" scroll="body" aria-label={title}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <StyleDialogLayout
            preview={
              <StylePreview
                widget={(scale && styled) ?? (isKnown ? widget : null)}
                size={size}
                cellPx={cellPx}
              />
            }
            notes={
              <Notes
                read={read}
                scale={scale}
                drawnIn={style}
                size={size}
                columns={columns}
                onRetry={reload}
              />
            }
          >
            <div className="flex flex-col gap-4">
              <FormField label={t('dashboards.edit.settings.device')}>
                <DeviceValuePicker
                  pick="device"
                  clearable={false}
                  value={deviceId === undefined ? null : { deviceId }}
                  onChange={(next) => {
                    if (next === null) return
                    setSeries('')
                    onDevice(next.deviceId)
                  }}
                />
              </FormField>
              {!isKnown && (
                <StyleField
                  choices={scale === null ? null : (styles ?? null)}
                  value={style ?? undefined}
                  subject={subject}
                  onChange={(next) => next !== 'now' && setPicked(next)}
                />
              )}
              {styled && style === 'chart' && subject !== 'battery' && (
                <SeriesField
                  widget={styled}
                  tile={tile}
                  callerId={callerId}
                  onChange={(_key, next) => typeof next === 'string' && setSeries(next)}
                />
              )}
            </div>
          </StyleDialogLayout>
        </DialogBody>
        <DialogFooter>
          <Button className={TOUCH} type="button" variant="ghost" onClick={onClose}>
            {t('dashboards.edit.cancel')}
          </Button>
          <Button
            className={TOUCH}
            type="button"
            disabled={scale === null}
            onClick={() => scale && styled && onDone(styled, size)}
          >
            {t('dashboards.edit.addDone')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
