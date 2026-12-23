/** OwnSwitches — this device's own switches: do not disturb, and whether it can be called. */

import { type KitWalkie, Section, ToggleRow } from '@dominevo/viewer-kit'
import React from 'react'
import { BellOffIcon } from './icons.js'
import { Row } from './kit-parts.js'
import { useIntercomText } from './use-intercom-text.js'

export function OwnSwitches({ walkie }: { readonly walkie: KitWalkie }): React.JSX.Element {
  const t = useIntercomText()
  return (
    <Section title={t('v2.intercom.thisDevice')}>
      <ToggleRow
        icon={BellOffIcon}
        label={t('v2.intercom.dndRow')}
        description={t('v2.intercom.dndRowDesc')}
        value={walkie.doNotDisturb}
        onValueChange={walkie.setDoNotDisturb}
        switchTestID="intercom-dnd"
        haptic="action"
      />
      <Row
        icon="mic"
        label={t('v2.intercom.calledRow')}
        value={walkie.canBeCalled ? t('v2.intercom.calledYes') : t('v2.intercom.calledNo')}
        last
        testID="intercom-called"
      />
    </Section>
  )
}
