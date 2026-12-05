/**
 * CcuDeviceDetail — an adopted device's state, controls and recent events, drawn by the host kit
 * (`DeviceControls`, `DeviceEvents`; planning#949). An app build without them draws nothing, so the
 * sheet keeps its own blocks.
 */
import React from 'react'
import { DeviceControls, DeviceEvents } from '@dominevo/viewer-kit'
import { Block, CardRow } from './CcuUi.js'
import { useCcuT } from './use-ccu-t.js'

export const HAS_DEVICE_KIT =
  typeof DeviceControls === 'function' && typeof DeviceEvents === 'function'

export function CcuDeviceDetail({
  deviceId,
}: {
  readonly deviceId: number
}): React.JSX.Element | null {
  const t = useCcuT()
  if (!HAS_DEVICE_KIT) return null
  return (
    <>
      <Block title={t('app.detail.controls')}>
        <CardRow first>
          <DeviceControls deviceId={deviceId} />
        </CardRow>
      </Block>
      <Block title={t('app.detail.events')}>
        <CardRow first>
          <DeviceEvents deviceId={deviceId} limit={10} />
        </CardRow>
      </Block>
    </>
  )
}
