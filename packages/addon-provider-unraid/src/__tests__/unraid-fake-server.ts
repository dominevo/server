/**
 * A fake Unraid server and the client that reads it, for the specs that drive the real
 * integration manager and client registry. Not a spec.
 */
import type { IScopedLogger, LogExtras } from '@dominevo/types'
import type {
  UnraidArrayInfo,
  UnraidClientLike,
  UnraidContainerInfo,
  UnraidVmInfo,
} from '../unraid-client-contract.js'

export interface LogLine {
  readonly level: string
  readonly message: string
  readonly extras: LogExtras | undefined
}

export function recordingLogger(lines: LogLine[]): IScopedLogger {
  const at =
    (level: string) =>
    (message: string, extras?: LogExtras): void => {
      lines.push({ level, message, extras })
    }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

/** One recorded client call: the domain method and the id it was given. */
export interface ClientCall {
  readonly method: string
  readonly id: string
}

/** The mutable server a fake client reads, so a spec can change what the next poll sees. */
export interface FakeServer {
  containers: readonly UnraidContainerInfo[]
  vms: readonly UnraidVmInfo[]
  arrayState: 'STARTED' | 'STOPPED'
  /** The Docker service is off: the container list cannot be read. */
  dockerOff: boolean
  /** The server does not answer: a connect and a poll both fail. */
  down: boolean
  /** The server refuses every action. */
  actionsFail: boolean
  /** `docker.stop` really stops the container: the next read lists it `exited`. */
  actionsApply: boolean
  /** While set, a poll's read stays out until the gate resolves. */
  gate: Promise<void> | null
  /** How many snapshot reads reached the server. */
  polls: number
  /** The CPU sample of the next poll. */
  cpuPercent: number
  readonly calls: ClientCall[]
  /** Array start/stop and parity: must never be reached through the broker. */
  readonly destructive: string[]
}

export function container(over: Partial<UnraidContainerInfo>): UnraidContainerInfo {
  return {
    id: 'c1',
    name: 'plex',
    state: 'running',
    image: 'example/plex:1',
    autostart: true,
    updateAvailable: false,
    cpuPercent: 3,
    memPercent: 4,
    ...over,
  }
}

export function fakeServer(): FakeServer {
  return {
    containers: [container({}), container({ id: 'c2', name: 'sonarr', state: 'exited' })],
    vms: [{ id: 'v1', name: 'win11', state: 'running' }],
    arrayState: 'STARTED',
    dockerOff: false,
    down: false,
    actionsFail: false,
    actionsApply: false,
    gate: null,
    polls: 0,
    cpuPercent: 17,
    calls: [],
    destructive: [],
  }
}

function arrayOf(server: FakeServer): UnraidArrayInfo {
  return {
    state: server.arrayState,
    capacityKb: { total: 2000, used: 500, free: 1500 },
    parityCheck: { running: true, progress: 42 },
    disks: [
      {
        id: 'd1',
        name: 'disk1',
        fsSizeBytes: 100,
        fsUsedBytes: 40,
        fsFreeBytes: 60,
        tempC: 31,
        healthy: true,
      },
    ],
  }
}

export function fakeClient(server: FakeServer): UnraidClientLike {
  const done = async (): Promise<void> => undefined
  const record =
    (method: string) =>
    async (id: string): Promise<void> => {
      if (server.actionsFail) throw new Error(`server refused ${method}`)
      server.calls.push({ method, id })
      if (server.actionsApply && method === 'docker.stop') {
        server.containers = server.containers.map((c) =>
          c.id === id ? { ...c, state: 'exited' } : c,
        )
      }
    }
  const destructive = (what: string) => async (): Promise<void> => {
    server.destructive.push(what)
  }
  return {
    connect: async () => {
      if (server.down) throw new Error('connect ECONNREFUSED')
    },
    disconnect: done,
    array: {
      get: async () => {
        server.polls += 1
        if (server.gate !== null) await server.gate
        if (server.down) throw new Error('read ETIMEDOUT')
        return arrayOf(server)
      },
      setState: destructive('array.setState'),
      parity: {
        start: destructive('parity.start'),
        cancel: destructive('parity.cancel'),
      },
    },
    docker: {
      list: async () => {
        if (server.dockerOff) throw new Error('docker service off')
        return server.containers
      },
      start: record('docker.start'),
      stop: record('docker.stop'),
      pause: record('docker.pause'),
      unpause: record('docker.unpause'),
    },
    vms: {
      list: async () => server.vms,
      start: record('vms.start'),
      stop: record('vms.stop'),
      pause: record('vms.pause'),
      resume: record('vms.resume'),
      forceStop: record('vms.forceStop'),
      reboot: record('vms.reboot'),
    },
    system: {
      cpu: async () => ({ percent: server.cpuPercent, tempC: 51, powerW: null }),
      info: async () => ({
        hostname: 'tower',
        machineUuid: 'uuid-1',
        macs: ['aa:bb'],
      }),
    },
    server: {
      info: async () => ({ flashGuid: 'flash-1', lanIp: '192.0.2.10' }),
    },
    notifications: {
      active: async () => ({
        activeCount: 2,
        latest: {
          id: 'n1',
          title: 'Disk warm',
          subject: 'disk1',
          description: 'disk1 is warm',
          importance: 'WARNING',
          timestamp: '2026-12-11T10:00:00.000Z',
        },
      }),
    },
    ups: {
      list: async () => [
        {
          id: 'ups1',
          name: 'APC',
          model: 'Back-UPS',
          status: 'ONLINE',
          chargeLevel: 97,
          estimatedRuntimeS: 1800,
          batteryHealth: 'Good',
          inputVoltage: 230,
          outputVoltage: 230,
          loadPercent: 21,
          nominalPowerW: 700,
          currentPowerW: 147,
        },
      ],
    },
  }
}
