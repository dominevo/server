import {
  lockControlCapability,
  lockCredentialsCapability,
  type DeviceContext,
  type IDeviceRuntimeState,
  type InferNativeProvider,
  type LockControlStatus,
  type LockCredentialsStatus,
} from '@dominevo/types'
import { matterNodes } from '../matter-gateway.js'
import { MatterAttributeId } from '../matter-attr-decode.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import { COLD_LOCK_CREDENTIALS, LockCredentialsService } from '../matter-lock-credentials.js'
import { planDoorLockCommand } from '../matter-lock-command.js'
import type { LockUserNameCache } from '../matter-lock-user-names.js'

/** What the lock registrations need from the behaviour that mounts them. */
export interface MatterLockEnv {
  readonly ctx: DeviceContext
  readonly runtimeState: IDeviceRuntimeState
  readonly deviceId: number
  readonly brokerId: string
  readonly nodeId: string
  readonly endpointId: number
  readonly lockUnbolting: boolean
  readonly lockUsers: LockUserNameCache | null
  /** The PIN requirement as the lock slice holds it; null while unknown. */
  readonly codeRequired: () => boolean | null
  /** Registers the core's state refresh, at the point the lock registration needs it. */
  readonly registerStateRefresh: () => void
  /** Invoke a cluster command on this endpoint via the live controller. */
  readonly invoke: (
    clusterId: number,
    commandName: string,
    args?: Record<string, unknown>,
  ) => Promise<unknown>
}

/** The lock-control and lock-credentials registrations (commands, PIN plan, users). */
export class MatterLockRegistrar {
  private readonly ctx: DeviceContext
  private readonly runtimeState: IDeviceRuntimeState
  private readonly deviceId: number
  private readonly brokerId: string
  private readonly nodeId: string
  private readonly endpointId: number

  constructor(private readonly env: MatterLockEnv) {
    this.ctx = env.ctx
    this.runtimeState = env.runtimeState
    this.deviceId = env.deviceId
    this.brokerId = env.brokerId
    this.nodeId = env.nodeId
    this.endpointId = env.endpointId
  }

  private invoke(clusterId: number, commandName: string, args?: Record<string, unknown>) {
    return this.env.invoke(clusterId, commandName, args)
  }

  registerLock(): void {
    // RequirePinForRemoteOperation as already cached for the node; unknown → null (D393).
    const cachedPin = matterNodes.getAttribute(
      this.brokerId,
      this.nodeId,
      this.endpointId,
      MatterClusterId.DoorLock,
      MatterAttributeId.RequirePinForRemoteOperation,
    )
    const COLD: LockControlStatus = {
      state: 'unlocked',
      codeRequired: typeof cachedPin === 'boolean' ? cachedPin : null,
      lastChangedAt: 0,
    }
    const provider: InferNativeProvider<typeof lockControlCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<LockControlStatus>('lock-control') ?? COLD,
      lock: async ({ code }) => {
        await this.invokeLock('lockDoor', 'locking', code)
      },
      unlock: async ({ code }) => {
        // A lock with a separate unbolt command: unlock = unbolt only, open = unlatch.
        await this.invokeLock(
          this.env.lockUnbolting ? 'unboltDoor' : 'unlockDoor',
          'unlocking',
          code,
        )
      },
      open: async () => {
        await this.invokeLock('unlockDoor', 'unlocking', undefined)
      },
    }
    this.ctx.registerNativeCap(lockControlCapability, provider)
    this.registerLockCredentials()
    this.env.registerStateRefresh()
    this.runtimeState.setCapState('lock-control', COLD)
  }

  /**
   * The lock's users and credentials (planning#1234). The slice is the cached table; the
   * lock is read only when the operator asks. A PIN is forwarded on the command and
   * nowhere else; the log line below names the user slot and the reason, never a value.
   */
  private registerLockCredentials(): void {
    const service = new LockCredentialsService({
      invoke: (commandName, args) => this.invoke(MatterClusterId.DoorLock, commandName, args),
      attribute: (attributeId) =>
        matterNodes.getAttribute(
          this.brokerId,
          this.nodeId,
          this.endpointId,
          MatterClusterId.DoorLock,
          attributeId,
        ),
      read: () =>
        this.runtimeState.getCapState<LockCredentialsStatus>('lock-credentials') ??
        COLD_LOCK_CREDENTIALS,
      write: (status) => this.runtimeState.setCapState('lock-credentials', status),
      invalidateName: (userIndex) => this.env.lockUsers?.invalidate(userIndex),
      onFault: (what, errorClass) => {
        this.ctx.logger.warn('Matter lock user change failed', {
          tags: { deviceId: this.deviceId },
          meta: {
            nodeId: this.nodeId,
            endpointId: this.endpointId,
            what,
            errorClass,
          },
        })
      },
      onRefused: (what, reason, code) => {
        this.ctx.logger.warn('Matter lock user change refused', {
          tags: { deviceId: this.deviceId },
          meta: {
            nodeId: this.nodeId,
            endpointId: this.endpointId,
            what,
            reason,
            code,
          },
        })
      },
    })
    const cold = (): LockCredentialsStatus => ({
      ...COLD_LOCK_CREDENTIALS,
      supported: service.supported(),
    })
    const provider: InferNativeProvider<typeof lockCredentialsCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<LockCredentialsStatus>('lock-credentials') ?? cold(),
      refreshUsers: async () => service.refreshUsers(),
      createUser: async ({ name, enabled }) => service.createUser({ name, enabled }),
      renameUser: async ({ userIndex, name }) => service.renameUser(userIndex, name),
      setUserEnabled: async ({ userIndex, enabled }) => service.setUserEnabled(userIndex, enabled),
      deleteUser: async ({ userIndex }) => service.deleteUser(userIndex),
      setCredential: async ({ userIndex, pin }) => service.setCredential(userIndex, pin),
      clearCredential: async ({ userIndex, kind, index }) =>
        service.clearCredential(userIndex, kind, index),
    }
    this.ctx.registerNativeCap(lockCredentialsCapability, provider)
    this.runtimeState.setCapState('lock-credentials', cold())
  }

  /**
   * Send lockDoor / unlockDoor. The final locked/unlocked state arrives on the
   * attribute subscription — this method only records the in-flight transition, and only when
   * there is one: a lock already where the command takes it reports no change, and nothing would
   * end the word.
   * A PIN is forwarded on the command and nowhere else.
   */
  private async invokeLock(
    commandName: 'lockDoor' | 'unlockDoor' | 'unboltDoor',
    pending: 'locking' | 'unlocking',
    code: string | undefined,
  ): Promise<void> {
    const plan = planDoorLockCommand({
      pinRequired: this.env.codeRequired(),
      code,
    })
    if (!plan.ok) {
      this.ctx.logger.warn('Matter lock command refused: PIN required and none was provided', {
        tags: { deviceId: this.deviceId },
        meta: {
          nodeId: this.nodeId,
          endpointId: this.endpointId,
          commandName,
        },
      })
      throw new Error('matter-broker: this lock requires a PIN for remote operation')
    }
    const previous = this.runtimeState.getCapState<LockControlStatus>('lock-control')
    const target: LockControlStatus['state'] = pending === 'locking' ? 'locked' : 'unlocked'
    // The seed says `unlocked` too, and nobody has read that lock yet.
    const alreadyThere = previous?.state === target && previous.lastChangedAt !== 0
    if (!alreadyThere) {
      this.runtimeState.patchCapState('lock-control', {
        state: pending,
        lastChangedAt: Date.now(),
      })
    }
    try {
      const args = 'pinCode' in plan.args ? plan.args : undefined
      await this.invoke(MatterClusterId.DoorLock, commandName, args)
    } catch (err) {
      if (previous !== undefined && !alreadyThere)
        this.runtimeState.setCapState('lock-control', previous)
      throw err
    }
  }
}
