/**
 * DevicesSection — every device of the CCU with its health, as one table (search, health / room / type /
 * radio filters, a sort sheet). A tap opens the device sheet (identity, live values, button events, links,
 * faults, rename, delete); the toolbar's `+` opens the pairing flow as a pushed screen.
 */
import React, { useState } from 'react'
import { View } from 'react-native'
import type { CcuSession } from './CcuSession.js'
import { withCcuName } from './CcuSession.js'
import { CcuDeviceTable } from './DeviceTable.js'
import { PairingScreen } from './PairingScreen.js'
import { SectionRoot, screenStyles } from './CcuScreens.js'
import { useCcuT } from './use-ccu-t.js'

export function DevicesSection({ session }: { readonly session: CcuSession }): React.JSX.Element {
  const t = useCcuT()
  const [pairing, setPairing] = useState(false)
  const { devices } = session
  const rows = devices.data?.devices
  return (
    <View style={screenStyles.fill}>
      {pairing ? (
        <PairingScreen
          trpc={session.trpc}
          integrationId={session.integrationId}
          onBack={() => {
            setPairing(false)
            devices.reload()
          }}
        />
      ) : null}
      {/* The table stays mounted under the pairing screen so its search, filters and sort come back as they were. */}
      <View style={pairing ? screenStyles.hidden : screenStyles.fill}>
        <SectionRoot
          title={t('app.sections.devices')}
          {...(rows === undefined
            ? {}
            : {
                subtitle: withCcuName(session, t('app.devices.subtitle', { count: rows.length })),
              })}
          actions={[
            {
              id: 'add',
              icon: 'plus',
              label: t('app.devices.add'),
              onPress: () => setPairing(true),
            },
          ]}
          reload={devices.reload}
          scroll={false}
        >
          <CcuDeviceTable
            rows={rows ?? []}
            state={devices.error !== null ? 'error' : rows === undefined ? 'loading' : 'ready'}
            error={devices.error}
            onRetry={devices.reload}
            onOpen={session.openDevice}
          />
        </SectionRoot>
      </View>
    </View>
  )
}
