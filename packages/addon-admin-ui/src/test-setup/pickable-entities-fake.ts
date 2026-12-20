// The device pickers read their provider labels and areas from the
// `pickableEntities.list({ kinds: ['device'] })` source (planning#1348), not
// from `deviceManager.listAll`. A spec that renders a picker over a hand-built
// tRPC client serves that method with the devices it already fakes.
export interface FakePickableDevice {
  readonly deviceId: number
  readonly name: string
  readonly type?: string
  readonly addonId?: string
  readonly areaId?: string
}

export interface FakePickableEntitiesRouter {
  readonly list: {
    readonly query: () => Promise<{
      readonly entries: readonly Record<string, unknown>[]
      readonly unreadable: readonly string[]
    }>
  }
}

export function fakePickableEntities(
  devices: readonly FakePickableDevice[] = [],
): FakePickableEntitiesRouter {
  return {
    list: {
      query: () =>
        Promise.resolve({
          entries: devices.map((d) => ({
            kind: 'device',
            deviceId: d.deviceId,
            name: d.name,
            type: d.type ?? 'camera',
            addonId: d.addonId ?? 'fake-provider',
            ...(d.areaId === undefined ? {} : { areaId: d.areaId }),
          })),
          unreadable: [],
        }),
    },
  }
}
