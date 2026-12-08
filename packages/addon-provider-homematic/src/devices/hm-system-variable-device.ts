import { z } from 'zod'
import {
  BaseDevice,
  binaryCapability,
  type BinaryStatus,
  type DeviceContext,
  type DeviceFeature,
  DeviceType,
  enumSensorCapability,
  type EnumSensorStatus,
  ingestReading,
  type InferNativeProvider,
  numericSensorCapability,
  type NumericSensorStatus,
  quantityFromUnit,
  type ReadingQuantity,
} from '@dominevo/types'
import type { HmSysVar } from 'nodehomematic'
import { type SysVarKind, sysVarReading } from '../ccu/ccu-system-variables.js'
import { homematicFacades } from '../homematic-facade-resolver.js'

/**
 * Persisted config of one system-variable device (planning#970). `sysVarId` is
 * the CCU's `ise_id`: it survives a rename of the variable, the name does not.
 */
export const hmSystemVariableSchema = z.object({
  integrationId: z.string().min(1).describe('Integration (CCU session) the variable belongs to'),
  system: z.literal('homematic'),
  sysVarId: z.string().min(1).describe('CCU ise_id of the system variable'),
  sysVarName: z.string().min(1),
  kind: z.enum(['binary', 'numeric', 'enum', 'text']),
  unit: z.string().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  valueList: z.array(z.string()).optional(),
})

export type HmSystemVariableConfig = z.infer<typeof hmSystemVariableSchema>

const COLD_BINARY: BinaryStatus = { on: false, lastChangedAt: 0 }
const COLD_NUMERIC: NumericSensorStatus = { value: null, lastFetchedAt: 0 }
const COLD_ENUM: EnumSensorStatus = { value: '', lastFetchedAt: 0 }

/**
 * One CCU system variable, read-only: a binary, numeric or state (text) sensor
 * that follows the gateway's hub read. The CCU pushes no event for a variable,
 * so the gateway publishes what its refresh read (`setSystemVariables`) and this
 * device takes ITS variable from that list; it never reads the CCU itself, and a
 * list that does not carry it changes nothing (D49: only the parent's complete
 * read may remove the device).
 */
export class HmSystemVariableDevice extends BaseDevice<typeof hmSystemVariableSchema> {
  readonly features: readonly DeviceFeature[] = []

  private readonly integrationId: string
  private readonly sysVarId: string
  private readonly kind: SysVarKind
  private readonly unit: string | undefined
  private unsub: (() => void) | null = null

  constructor(ctx: DeviceContext) {
    const cfg = hmSystemVariableSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, hmSystemVariableSchema, { type: DeviceType.Sensor })
    this.integrationId = cfg.integrationId
    this.sysVarId = cfg.sysVarId
    this.kind = cfg.kind
    this.unit = cfg.unit
    this.registerKindCap()
    void this.updateSourceInfo({ id: cfg.sysVarId, system: 'homematic' })
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    this.unsub = homematicFacades.onSystemVariables(this.integrationId, (vars) => this.apply(vars))
    const known = homematicFacades.systemVariables(this.integrationId)
    if (known !== null) this.apply(known)
  }

  override async removeDevice(): Promise<void> {
    this.unsub?.()
    this.unsub = null
    await super.removeDevice()
  }

  private registerKindCap(): void {
    switch (this.kind) {
      case 'binary': {
        const provider: InferNativeProvider<typeof binaryCapability> = {
          getStatus: async () =>
            this.runtimeState.getCapState<BinaryStatus>('binary') ?? COLD_BINARY,
        }
        this.ctx.registerNativeCap(binaryCapability, provider)
        return
      }
      case 'numeric': {
        const provider: InferNativeProvider<typeof numericSensorCapability> = {
          getStatus: async () =>
            this.runtimeState.getCapState<NumericSensorStatus>('numeric-sensor') ?? COLD_NUMERIC,
        }
        this.ctx.registerNativeCap(numericSensorCapability, provider)
        return
      }
      case 'enum':
      case 'text': {
        const provider: InferNativeProvider<typeof enumSensorCapability> = {
          getStatus: async () =>
            this.runtimeState.getCapState<EnumSensorStatus>('enum-sensor') ?? COLD_ENUM,
        }
        this.ctx.registerNativeCap(enumSensorCapability, provider)
        return
      }
    }
  }

  /** Take this device's variable out of an ANSWERED read; absent from it = nothing changes. */
  private apply(vars: readonly HmSysVar[]): void {
    const variable = vars.find((candidate) => candidate.id === this.sysVarId)
    if (variable === undefined) {
      this.ctx.logger.debug('Homematic system variable not in the CCU read, state kept', {
        tags: { deviceId: this.id },
        meta: { sysVarId: this.sysVarId },
      })
      return
    }
    const reading = sysVarReading(variable)
    if (reading === null) {
      this.ctx.logger.warn('Homematic system variable value does not fit its type, state kept', {
        tags: { deviceId: this.id },
        meta: { sysVarId: this.sysVarId, type: variable.type },
      })
      return
    }
    const now = Date.now()
    switch (reading.kind) {
      case 'binary': {
        const prev = this.runtimeState.getCapState<BinaryStatus>('binary') ?? COLD_BINARY
        const lastChangedAt =
          prev.on === reading.on && prev.lastChangedAt > 0 ? prev.lastChangedAt : now
        this.runtimeState.setCapState('binary', {
          on: reading.on,
          lastChangedAt,
        })
        return
      }
      case 'numeric': {
        const quantity = this.quantity()
        const result = ingestReading({
          value: reading.value,
          rawUnit: quantity === 'none' ? undefined : this.unit,
          quantity,
        })
        if (!result.ok) {
          this.ctx.logger.warn('numeric reading refused', {
            tags: { deviceId: this.id },
            meta: { quantity, unit: this.unit ?? '', reason: result.reason },
          })
          return
        }
        if (this.sourceInfo.quantity !== quantity) void this.updateSourceInfo({ quantity })
        this.runtimeState.setCapState('numeric-sensor', {
          value: result.value,
          lastFetchedAt: now,
        })
        return
      }
      case 'enum':
      case 'text':
        this.runtimeState.setCapState('enum-sensor', {
          value: reading.value,
          lastFetchedAt: now,
        })
        return
    }
  }

  /** The unit the CCU names decides the quantity; a unit nothing knows reads as a plain number. */
  private quantity(): ReadingQuantity {
    if (this.unit === undefined || this.unit.trim() === '') return 'none'
    const learned = quantityFromUnit(this.unit)
    return learned === undefined || learned === 'device' ? 'none' : learned
  }
}
