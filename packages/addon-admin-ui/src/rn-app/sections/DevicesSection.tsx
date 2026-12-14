/**
 * DevicesSection — the device list, and a device as a pushed screen. A device opened from another one
 * (its parent, a child, a linked device) is pushed on top of it, so Back walks the same way home. The
 * reads and the filters live here, above the list and the detail: coming back finds the list as it was.
 */
import React, { useState } from 'react'
import { DeviceDetailScreen } from '../devices/DeviceDetailScreen.js'
import { DeviceList } from '../devices/DeviceList.js'
import { useDevicesData } from '../devices/devices-api.js'
import { NO_FILTERS, type DeviceFilters } from '../devices/devices-model.js'
import { Screen, ScreenBody, useRefreshAction } from '../shared/AdminUi.js'
import { useAdminT } from '../shared/use-admin-t.js'

export function DevicesSection(): React.JSX.Element {
  const t = useAdminT()
  const data = useDevicesData()
  const [filters, setFilters] = useState<DeviceFilters>(NO_FILTERS)
  const [opened, setOpened] = useState<readonly number[]>([])
  const refresh = useRefreshAction(data.reloadAll)

  const current = opened[opened.length - 1]
  if (current !== undefined) {
    return (
      <DeviceDetailScreen
        key={current}
        deviceId={current}
        data={data}
        onBack={() => setOpened((stack) => stack.slice(0, -1))}
        onOpen={(id) => setOpened((stack) => [...stack, id])}
      />
    )
  }
  return (
    <Screen title={t('devices.title')} actions={[refresh]}>
      <ScreenBody>
        <DeviceList
          data={data}
          filters={filters}
          onFilters={setFilters}
          onOpen={(id) => setOpened([id])}
        />
      </ScreenBody>
    </Screen>
  )
}
