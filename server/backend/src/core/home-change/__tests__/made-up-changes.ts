/**
 * The made-up home of `home-read`, with things to change in it. The specs and the function benchmark
 * (`scripts/eval/assistant-tools`) ask the same one.
 */
import { type ActionStep, DeviceRole, DeviceType, type IScopedLogger } from '@dominevo/types'
import type { HomeDevice, HomeReads, HomeStatuses } from '../../home-read/ports.js'
import { placedDevices } from '../../home-read/home-devices.js'
import { device, madeUpHome } from '../../home-read/__tests__/made-up-home.js'
import type { ChangeCall, ChangePorts, DeviceFacts, RunnableAction } from '../ports.js'

export const MORE_DEVICES: readonly HomeDevice[] = [
  device(20, 'Presa frigorifero', DeviceType.Switch, 'a-kitchen', { role: DeviceRole.Outlet }),
  device(21, 'Sirena giardino', DeviceType.Switch, 'a-garden', { role: DeviceRole.Siren }),
  device(22, 'Buonanotte', DeviceType.Script, null),
  device(23, 'Luci al tramonto', DeviceType.Automation, null),
  device(24, 'Luce cantina', DeviceType.Light, 'a-garage', { online: false }),
  device(25, 'Tenda cucina', DeviceType.Cover, 'a-kitchen', { role: DeviceRole.CoverCurtain }),
]
const MORE_STATUSES: HomeStatuses = {
  20: { switch: { on: true, lastChangedAt: 1 } },
  21: { switch: { on: false, lastChangedAt: 1 } },
  22: { 'script-runner': { isRunning: false } },
  23: { 'automation-control': { enabled: true } },
  25: { cover: { state: 'open', position: null, lastChangedAt: 1 } },
}

export const command = (
  actionId: string,
  ...ids: number[]
): Extract<ActionStep, { kind: 'command' }> => ({
  kind: 'command',
  target: { kind: 'devices', ids },
  actionId,
})
export const actionOf = (
  name: string,
  steps: readonly ActionStep[] | null,
  over: Partial<RunnableAction['action']> = {},
): RunnableAction => ({
  action: {
    id: `internal:${name}`,
    name,
    ...(steps === null ? {} : { steps: [...steps] }),
    ...over,
  },
  cameraId: null,
})
export const ACTIONS: readonly RunnableAction[] = [
  actionOf('Serata film', [command('switch.off', 1), command('cover.close', 7)]),
  actionOf('Rientro', [command('switch.on', 1), command('cover.open', 8)]),
]

export interface MadeUpChanges extends ChangePorts {
  readonly made: ChangeCall[]
}

export function madeUpChanges(
  over: Partial<ChangePorts> = {},
  devices: Partial<HomeReads> = {},
): MadeUpChanges {
  const made: ChangeCall[] = []
  const home = madeUpHome()
  const reads: HomeReads = {
    ...home,
    devices: async () => [...(await home.devices()), ...MORE_DEVICES],
    devicesWith: async (caps) => [
      ...(await home.devicesWith(caps)),
      ...Object.entries(MORE_STATUSES)
        .filter(([, statuses]) => caps.some((cap) => cap in statuses))
        .map(([id]) => Number(id)),
    ],
    statuses: async (ids, caps) => {
      const known = await home.statuses(ids, caps)
      return Object.fromEntries(
        ids.map((id) => [String(id), MORE_STATUSES[String(id)] ?? known[String(id)] ?? {}]),
      )
    },
    ...devices,
  }
  return {
    made,
    reads,
    lang: 'en',
    facts: async (ids) => {
      const placed = await placedDevices(reads)
      const names = new Map(placed.map(({ id, name }) => [id, name]))
      return new Map(
        placed
          .filter(({ id }) => ids.includes(id))
          .map(({ id, type, role, name, room, parentDeviceId }): [number, DeviceFacts] => [
            id,
            {
              type,
              role: role ?? null,
              name,
              room,
              parentName: names.get(parentDeviceId ?? -1) ?? null,
              alsoCalled: [],
            },
          ]),
      )
    },
    may: () => true,
    switchOptions: async () => undefined,
    actions: async () => ACTIONS,
    make: async (call) => {
      made.push(call)
    },
    ...over,
  }
}

export const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}
