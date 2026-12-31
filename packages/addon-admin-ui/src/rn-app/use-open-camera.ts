/**
 * The viewer's page of a camera. Back returns to the dashboard as it was. When the viewer does not
 * open it, the person is told why.
 */
import { useNotice } from '@dominevo/viewer-kit'
import { useCallback } from 'react'
import { useKitOpenDevice } from './kit-parts'
import { useWords } from './words'

export function useOpenCamera(): (deviceId: number) => void {
  const openDevice = useKitOpenDevice()
  const notice = useNotice()
  const text = useWords()
  return useCallback(
    (deviceId) => {
      const said = openDevice(deviceId)
      if (said !== 'opened') notice({ title: text(`dashboardsApp.camera.${said}`) })
    },
    [openDevice, notice, text],
  )
}
