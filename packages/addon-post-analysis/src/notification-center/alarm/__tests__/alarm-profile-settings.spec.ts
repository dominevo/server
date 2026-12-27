/** A profile keeps every per-mode setting: through a save, a switch and a restart. */
import { type NcAlarmModeDelays, NcAlarmModeDelaysSchema } from '@dominevo/types'
import { expect, it } from 'vitest'
import { NcAlarmPanelDevice } from '../alarm-panel-device.js'
import { makePanelContext } from './panel-test-context.js'

/** `Required`: a new field has to be added here, and then has to survive. */
const NIGHT: Required<NcAlarmModeDelays> = {
  mode: 'night',
  exitDelaySec: 11,
  entryDelaySec: 12,
  triggeredDurationSec: 13,
  postTriggeredAction: 'doNothing',
  schedule: {
    windows: [{ days: [1, 2], startMinute: 60, endMinute: 120 }],
    timezone: 'Europe/London',
    invert: true,
    modes: { season: 'winter', holiday: false },
  },
  notifyDuringEntryDelay: true,
  notifySensorRewatched: true,
  notifySensorIgnored: true,
}

it('switching profile and back gives the same settings, also after a restart', async () => {
  expect(Object.keys(NIGHT).toSorted()).toEqual(
    Object.keys(NcAlarmModeDelaysSchema.shape).toSorted(),
  )
  const config: Record<string, unknown> = {}
  const panel = new NcAlarmPanelDevice(makePanelContext(config, []).ctx)
  const first = panel.profilesView().activeId
  await panel.applySettings({ modeDelays: [NIGHT] })
  expect(panel.settings().modeDelays).toEqual([NIGHT])
  await panel.createProfile({ name: 'Holiday', newId: 'holiday', source: { kind: 'defaults' } })
  await panel.activateProfile('holiday')
  expect(panel.settings().modeDelays).toEqual([])
  panel.stopCountdown()

  const again = new NcAlarmPanelDevice(makePanelContext(config, []).ctx)
  await again.activateProfile(first)
  expect(again.settings().modeDelays).toEqual([NIGHT])
  again.stopCountdown()
})
