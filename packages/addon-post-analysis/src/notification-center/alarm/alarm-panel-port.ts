/**
 * The dominevo panel device, as the Notification Center sees it.
 *
 * One adapter, used by the addon's wiring and by every spec that drives the
 * real device through the real centre — so a method added to the port is
 * wired in ONE place, and a spec cannot quietly pass with a hand-written
 * adapter that forgot it.
 */

import type { NcAlarmPanelPort } from '../index.js'
import { NC_ALARM_MODES, type NcAlarmPanelDevice } from './alarm-panel-device.js'

export function ncAlarmPanelPort(panel: NcAlarmPanelDevice): NcAlarmPanelPort {
  return {
    deviceId: panel.id,
    settings: () => panel.settings(),
    applySettings: (patch) => panel.applySettings(patch),
    profilesView: () => panel.profilesView(),
    createProfile: (input) => panel.createProfile(input),
    renameProfile: (id, name) => panel.renameProfile(id, name),
    deleteProfile: (id) => panel.deleteProfile(id),
    activateProfile: (id) => panel.activateProfile(id),
    availableModes: () => NC_ALARM_MODES,
    triggerFromRule: (source) => panel.triggerFromRule(source),
    classifyRuleMatch: (source) => panel.classifyRuleMatch(source),
    announceLifted: (deviceId, now) => panel.announceLifted(deviceId, now),
    excludedDevices: () => panel.excludedDevices(),
    exclusionPhases: () => panel.exclusionPhases(),
    rememberedLocks: () => panel.rememberedLocks(),
    forgetDevice: (deviceId) => panel.forgetDevice(deviceId),
    bypassInput: (input) => panel.bypassInput(input),
    inputBypasses: () => panel.inputBypasses(),
    pruneInputBypasses: (keep) => panel.pruneInputBypasses(keep),
    currentState: () => panel.currentState(),
    currentTarget: () => panel.currentTarget(),
    armWith: (mode, options) => panel.armWith(mode, options),
    armAnyway: (refusalId) => panel.armAnyway(refusalId),
    disarm: (userId) => panel.disarm(userId),
    observeLock: (deviceId, change, at) => panel.observeLock(deviceId, change, at),
    reconcileLocks: () => panel.reconcileLocks(),
    lockViews: (lockIds) => panel.lockViews(lockIds),
    observeOpening: (deviceId, reading, now, options) =>
      panel.observeOpening(deviceId, reading, now, options),
  }
}
