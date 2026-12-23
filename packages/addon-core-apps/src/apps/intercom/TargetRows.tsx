/**
 * TargetRows — the groups and the devices of the answered list, one row each with its hold-to-talk control. One floor
 * at a time: while a row holds it, every other control rests.
 */

import { type KitWalkie, type KitWalkieTarget, Section } from '@dominevo/viewer-kit'
import React from 'react'
import { HoldToTalkButton } from './HoldToTalkButton.js'
import { holdsFloor, isActive, rowDescriptionKey, rowIconOf } from './intercom-view.js'
import { Row } from './kit-parts.js'
import { useIntercomText } from './use-intercom-text.js'

interface TargetRowsProps {
  readonly rows: readonly KitWalkieTarget[]
  readonly walkie: KitWalkie
}

function TargetRows({ rows, walkie }: TargetRowsProps): React.JSX.Element {
  const t = useIntercomText()
  const { talk } = walkie
  const busy = holdsFloor(talk)
  return (
    <>
      {rows.map((row, index) => {
        const active = isActive(talk, row)
        const descriptionKey = rowDescriptionKey(row)
        return (
          <Row
            key={row.key}
            testID={`intercom-row-${row.key}`}
            icon={rowIconOf(row)}
            label={row.name}
            description={descriptionKey === null ? (row.ownerName ?? undefined) : t(descriptionKey)}
            disabled={!row.talkable}
            last={index === rows.length - 1}
            right={
              <HoldToTalkButton
                testID={`intercom-talk-${row.key}`}
                name={row.name}
                active={active}
                disabled={!row.talkable || (busy && !active)}
                onPressIn={() => walkie.press(row.key)}
                onPressOut={walkie.release}
              />
            }
          />
        )
      })}
    </>
  )
}

export function TargetLists({
  groups,
  devices,
  walkie,
}: {
  readonly groups: readonly KitWalkieTarget[]
  readonly devices: readonly KitWalkieTarget[]
  readonly walkie: KitWalkie
}): React.JSX.Element {
  const t = useIntercomText()
  return (
    <>
      {groups.length > 0 ? (
        <Section title={t('v2.intercom.groupsTitle')}>
          <TargetRows rows={groups} walkie={walkie} />
        </Section>
      ) : null}
      {devices.length > 0 ? (
        <Section title={t('v2.intercom.devicesTitle')}>
          <TargetRows rows={devices} walkie={walkie} />
        </Section>
      ) : null}
    </>
  )
}
