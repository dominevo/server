/**
 * When the hub reads its word on the live protocol again (planning#1368): at start, on every event
 * after which a TURN provider may answer differently, and on each call of `refresh` that the addon's
 * own reconcile timer makes: events may be dropped.
 */
import { EventCategory } from '@dominevo/types'
import { LiveProtocolWord, type LiveProtocolWordPorts } from './live-protocol-word.js'

export const LIVE_PROTOCOL_EVENTS = [
  EventCategory.IntegrationInstancesChanged,
  EventCategory.IntegrationEnabled,
  EventCategory.IntegrationDisabled,
  EventCategory.IntegrationDeleted,
  EventCategory.AddonStarted,
  EventCategory.AddonStopped,
  EventCategory.AddonRestarted,
  EventCategory.AddonUpdated,
  EventCategory.AddonInstalled,
  EventCategory.AddonUninstalled,
  EventCategory.CapabilityBindingChanged,
  EventCategory.SystemAddonsReady,
] as const

export function wireLiveProtocolWord(
  ports: LiveProtocolWordPorts,
  subscribe: (category: EventCategory, handler: () => void) => void,
): LiveProtocolWord {
  const word = new LiveProtocolWord(ports)
  for (const category of LIVE_PROTOCOL_EVENTS) subscribe(category, () => void word.refresh())
  void word.refresh()
  return word
}
