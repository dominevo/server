/**
 * What a press on a device opens, the same for everyone. The open device is in the
 * address (`?detail=<id>`) with a history entry of its own: Back closes it and stays on the page, in
 * a browser as in the phone app.
 */
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogTitle,
  useModalUrlFlag,
} from '@dominevo/ui-library'
import { type ReactNode, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { DeviceDetailView } from './DeviceDetailView'

export interface DetailSheetState {
  readonly deviceId: number | null
  readonly open: (deviceId: number) => void
  readonly close: () => void
}

export function useDeviceDetailSheet(): DetailSheetState {
  const { value, openModal, close } = useModalUrlFlag('detail')
  const asked = value === null ? Number.NaN : Number(value)
  const open = useCallback((id: number) => openModal(String(id)), [openModal])
  return { deviceId: Number.isInteger(asked) && asked > 0 ? asked : null, open, close }
}

export interface DeviceDetailSheetProps {
  readonly callerId: string
  readonly deviceId: number
  readonly onClose: () => void
}

export function DeviceDetailSheet(props: DeviceDetailSheetProps): ReactNode {
  const { callerId, deviceId, onClose } = props
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="sm" placement="sheet-on-mobile" scroll="body">
        {/* The detail names the device; its first line leaves room for the close button. */}
        <DialogTitle className="sr-only">{t('dashboards.detail.title')}</DialogTitle>
        <DialogBody className="[&_[data-detail-head]]:pr-12">
          <DeviceDetailView
            key={deviceId}
            callerId={callerId}
            deviceId={deviceId}
            onClose={onClose}
          />
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
