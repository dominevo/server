/**
 * climate-window-watch — raises `ClimateWindowOpenWhileRunning` when a climate
 * has run for its alert minutes with a linked window contact open.
 *
 * Hub-only. It reads the links through the `climate-window` cap and the state
 * of the climate and its contacts from `device.state-changed`, and emits one
 * device event per open episode. It never switches a climate off: that is the
 * operator's, from the alert button. Its only actuation is to restore the mode
 * a climate had when it was switched off after the alert fired, once every
 * linked contact is closed. The hold start and that resume entry are kept in
 * this addon's per-device store, so a restart neither loses nor repeats them.
 * A notification rule turns the event into buttons (a later piece).
 */
import {
  BaseAddon,
  bareAddonId,
  DeviceType,
  deviceRemovalHookCapability,
  EventCategory,
  type ProviderRegistration,
  errMsg,
} from '@dominevo/types'
import { parseConfirmedStateChanged } from '../shared/device-state-changed.js'
import { ClimateWindowWatcher, type ClimateWindowOpenEvent } from './watcher.js'
import { createWatchRemovalHook, HOLD_KEY } from './removal-hook.js'
import { RESUME_KEY, resumeFromStore } from './resume-ledger.js'
import type { HoldState } from './watch.js'

/**
 * Links and thresholds are re-read at this pace, to pick up Customize edits. A
 * `climate-window` change event would replace this poll; until one exists it is
 * the only way an edit reaches the watcher.
 */
const REFRESH_INTERVAL_MS = 60_000

/** The persisted shape of a hold; anything else reads as no hold. */
function holdFromStore(raw: unknown): HoldState | null {
  if (typeof raw !== 'object' || raw === null) return null
  const since = Reflect.get(raw, 'since')
  const fired = Reflect.get(raw, 'fired')
  return typeof since === 'number' && typeof fired === 'boolean' ? { since, fired } : null
}

export class ClimateWindowWatchAddon extends BaseAddon<Record<string, unknown>> {
  private watcher: ClimateWindowWatcher | null = null

  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const { api, logger, settings } = this.ctx
    const watcher = new ClimateWindowWatcher({
      logger: logger.child('climate-window-watch'),
      now: () => Date.now(),
      listClimateIds: async () =>
        (await api.deviceManager.listAll.query({ projection: 'slim' }))
          .filter((d) => d.type === DeviceType.Climate)
          .map((d) => d.id),
      readLinks: async (climateId) => {
        const [contacts, minutes] = await Promise.all([
          api.climateWindow.getWindowContacts.query({ deviceId: climateId }),
          api.climateWindow.getWindowAlertMinutes.query({
            deviceId: climateId,
          }),
        ])
        return { contactIds: contacts.contactIds, minutes: minutes.minutes }
      },
      readSlice: (deviceId, capName) =>
        api.deviceState.getCapSlice.query({
          deviceId,
          capName,
          confirmed: true,
        }),
      loadHold: async (climateId) =>
        holdFromStore((await settings?.readDeviceStore(climateId))?.[HOLD_KEY]),
      saveHold: async (climateId, state) => {
        // `undefined` is not a clearable value for a store patch; null is the cleared hold.
        await settings?.writeDeviceStore(climateId, { [HOLD_KEY]: state })
      },
      loadResume: async (climateId) =>
        resumeFromStore((await settings?.readDeviceStore(climateId))?.[RESUME_KEY]),
      saveResume: async (climateId, entry) => {
        await settings?.writeDeviceStore(climateId, { [RESUME_KEY]: entry })
      },
      setMode: async (climateId, mode) => {
        await api.climateControl.setMode.mutate({ deviceId: climateId, mode })
      },
      emit: (event) => this.emitOpenWhileRunning(event),
    })
    this.watcher = watcher
    this.ctx.addDisposer(
      this.ctx.eventBus.subscribe({ category: EventCategory.DeviceStateChanged }, (event) => {
        // What the device REPORTED, never a held command (D1061).
        const data = parseConfirmedStateChanged(event.data)
        if (data !== null) watcher.onState(data.deviceId, data.capName, data.slice)
      }),
    )
    this.ctx.addDisposer(async () => this.stopWatching())
    void this.refreshSafely(watcher)
    watcher.startPolling(REFRESH_INTERVAL_MS, (err) =>
      this.ctx.logger.error('climate-window-watch: refresh failed, watching with what is known', {
        meta: { error: errMsg(err) },
      }),
    )
    logger.info('climate-window-watch started')
    return this.removalRegistrations()
  }

  /** The tombstone clears a deleted climate's hold and resume entry (D865). */
  private removalRegistrations(): ProviderRegistration[] {
    const settings = this.ctx.settings
    if (settings === undefined) return []
    return [
      {
        capability: deviceRemovalHookCapability,
        provider: createWatchRemovalHook({
          readDeviceStore: (id) => settings.readDeviceStore(id),
          clearDeviceStore: (id) => settings.clearDeviceStore(id),
          listDeviceStoreIds: () => settings.listDeviceStoreIds(),
        }),
      },
    ]
  }

  protected async onShutdown(): Promise<void> {
    this.stopWatching()
  }

  private stopWatching(): void {
    this.watcher?.stop()
  }

  private async refreshSafely(watcher: ClimateWindowWatcher): Promise<void> {
    try {
      await watcher.refresh()
    } catch (err) {
      this.ctx.logger.error('climate-window-watch: refresh failed, watching with what is known', {
        meta: { error: errMsg(err) },
      })
    }
  }

  private emitOpenWhileRunning(event: ClimateWindowOpenEvent): void {
    this.ctx.eventBus.emit({
      id: crypto.randomUUID(),
      timestamp: new Date(),
      source: {
        type: 'device',
        id: event.deviceId,
        addonId: bareAddonId(this.ctx.id),
        deviceId: event.deviceId,
      },
      category: EventCategory.ClimateWindowOpenWhileRunning,
      data: { ...event },
    })
  }
}
