/**
 * An in-process addon's settings reads NAME the addon on the door.
 *
 * The settings-door census keys its traffic by caller; a forked runner's call
 * carries the transport stamp, an in-process one carried nothing, so the three
 * heaviest rows of the live census all read "(in-process)". The stamp is for
 * ATTRIBUTION only — nothing authorises on it.
 *
 * Real engine, real dispatcher, real census: the caller is read back from the
 * census window, which is the thing an operator reads.
 */
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDataStoreDispatch } from '../../builtins/storage-orchestrator/data-store-dispatch.js'
import {
  createSettingsQueryCensus,
  SETTINGS_QUERY_UNKNOWN_CALLER,
  type SettingsQueryCensus,
} from '../../builtins/storage-orchestrator/settings-query-census.js'
import { SqliteSettingsBackend } from '../../builtins/sqlite-storage/sqlite-settings-backend.js'
import { ConfigManager } from '../config-manager.js'

const tmpDirs: string[] = []
const backends: SqliteSettingsBackend[] = []

beforeEach(() => {
  // ConfigManager's bootstrap console lines are documented residuals.
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(async () => {
  vi.restoreAllMocks()
  for (const b of backends.splice(0)) await b.shutdown()
  for (const d of tmpDirs.splice(0)) await fs.rm(d, { recursive: true, force: true })
})

async function censusedConfig(census: SettingsQueryCensus): Promise<ConfigManager> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-door-caller-'))
  tmpDirs.push(dir)
  const backend = new SqliteSettingsBackend(path.join(dir, 'dominevo.db'))
  await backend.initialize()
  backends.push(backend)
  const cm = new ConfigManager()
  cm.setSettingsDoor(createDataStoreDispatch(() => [backend], undefined, census))
  await cm.whenSystemSettingsPreloaded()
  return cm
}

describe('ConfigManager.createSettingsView — door caller attribution', () => {
  it('names the owning addon on its addon-settings and device-settings range reads', async () => {
    const census = createSettingsQueryCensus()
    const cm = await censusedConfig(census)
    const view = cm.createSettingsView('alerts')
    await view.writeAddonStore({ a: 1 })
    await view.writeDeviceStore(7, { b: 2 })
    census.drain(10)

    expect(await view.readAddonStore()).toEqual({ a: 1 })
    expect((await view.readDeviceStoreBatch([7])).get(7)).toEqual({ b: 2 })
    expect(await view.readDeviceStore(7)).toEqual({ b: 2 })

    const window = census.drain(10)
    expect(window.totalCalls).toBe(3)
    expect(window.top.map((r) => `${r.caller}/${r.collection}=${r.calls}`).toSorted()).toEqual([
      'alerts/addon-device-settings=2',
      'alerts/addon-settings=1',
    ])
    expect(window.top.some((r) => r.caller === SETTINGS_QUERY_UNKNOWN_CALLER)).toBe(false)
  })

  it('keeps two addons apart on the same collection', async () => {
    const census = createSettingsQueryCensus()
    const cm = await censusedConfig(census)
    census.drain(10)
    await cm.createSettingsView('alerts').readAddonStore()
    await cm.createSettingsView('recorder').readAddonStore()
    await cm.createSettingsView('recorder').readAddonStore()
    expect(
      census
        .drain(10)
        .top.map((r) => `${r.caller}=${r.calls}`)
        .toSorted(),
    ).toEqual(['alerts=1', 'recorder=2'])
  })
})
