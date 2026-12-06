/**
 * The composed device of an input helper (planning#982): a toggle, a number, a
 * select, a text or a date that has no hardware behind it. The composer owns
 * its VALUE: it lives in the composer's per-device settings store (the standard
 * store, which device-manager clears when the device is deleted, D865), never
 * in the Composition — a write must not re-apply the block.
 *
 * A write validates against the spec and refuses by NAME, writes the store
 * first, then the slice. A store that refuses leaves the slice as it was. The
 * device serves its own commands: nothing is fanned out.
 */
import {
  type CapabilityDefinition,
  checkInputValue,
  controlCapability,
  type DeviceConstructor,
  type DeviceContext,
  errMsg,
  initialInputValue,
  inputDeviceShape,
  type InputHelperSpec,
  type InputRefusalCode,
  inputSlice,
  type InputValue,
  selectStep,
  storedInputValue,
  switchCapability,
} from '@dominevo/types'
import { ComposedDevice } from './composed-device.js'

/** The key of the held value in the composer's per-device settings store. */
export const INPUT_VALUE_STORE_KEY = 'inputValue'

/** Where an input helper's value is kept: the composer's per-device settings store. */
export interface InputValuePort {
  read(deviceId: number): Promise<unknown>
  write(deviceId: number, value: InputValue): Promise<void>
}

/** A deployment that attached no store: reads find nothing and a write refuses. */
export const NO_INPUT_STORE: InputValuePort = {
  read: async () => undefined,
  write: async () => {
    throw new Error('no per-device settings store is attached to the composer')
  },
}

/** A write the helper refused. `code` names why; nothing changed. */
export class InputWriteRefused extends Error {
  constructor(
    readonly code: InputRefusalCode | 'store-failed',
    message: string,
  ) {
    super(`${code}: ${message}`)
    this.name = 'InputWriteRefused'
  }
}

export class InputComposedDevice extends ComposedDevice {
  private seeded = false

  constructor(
    ctx: DeviceContext,
    private readonly spec: InputHelperSpec,
    private readonly store: InputValuePort,
  ) {
    super(ctx, inputDeviceShape(spec).type, [], 'own', 'unknown', false)
    this.registerOwnCaps()
  }

  private registerOwnCaps(): void {
    const spec = this.spec
    if (spec.variant === 'toggle') {
      this.ctx.registerNativeCap(switchCapability, {
        setState: async (input) => this.hold(input.on),
      })
      return
    }
    const step = (direction: 'next' | 'previous', cycle: boolean): Promise<void> =>
      this.stepBy(direction, cycle)
    const stepper =
      spec.variant === 'select' || spec.variant === 'number'
        ? {
            next: (input: { readonly cycle: boolean }) => step('next', input.cycle),
            previous: (input: { readonly cycle: boolean }) => step('previous', input.cycle),
            first: () => this.edge('first'),
            last: () => this.edge('last'),
          }
        : {}
    this.ctx.registerNativeCap(controlCapability, {
      setValue: async (input) => this.hold(input.control.value, input.control.kind),
      ...stepper,
    })
  }

  private cap(): CapabilityDefinition {
    return this.spec.variant === 'toggle' ? switchCapability : controlCapability
  }

  /** The value the slice holds now, or null when it was never seeded. */
  private current(): InputValue | null {
    const slice: unknown = this.runtimeState.getCapState(this.cap().name)
    if (typeof slice !== 'object' || slice === null) return null
    const value: unknown =
      this.spec.variant === 'toggle' ? Reflect.get(slice, 'on') : Reflect.get(slice, 'value')
    return typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string'
      ? value
      : null
  }

  /** Store first, then the slice. A refused or failed write changes nothing. */
  private async hold(value: InputValue, kind?: string): Promise<void> {
    if (kind !== undefined && kind !== controlKindOf(this.spec)) {
      throw new InputWriteRefused('wrong-kind', `this is a ${this.spec.variant} input, not ${kind}`)
    }
    const refusal = checkInputValue(this.spec, value)
    if (refusal !== null) {
      this.ctx.logger.warn('input helper write refused', {
        tags: { deviceId: this.id },
        meta: { code: refusal.code, reason: refusal.message },
      })
      throw new InputWriteRefused(refusal.code, refusal.message)
    }
    try {
      await this.store.write(this.id, value)
    } catch (err: unknown) {
      this.ctx.logger.error('input helper value was not saved — the slice is unchanged', {
        tags: { deviceId: this.id },
        meta: { error: errMsg(err) },
      })
      throw new InputWriteRefused('store-failed', `the value was not saved (${errMsg(err)})`)
    }
    this.publish(value)
  }

  private publish(value: InputValue): void {
    this.runtimeState.setCapState(this.cap().name, {
      ...inputSlice(this.spec, value, Date.now()),
    })
  }

  private async stepBy(direction: 'next' | 'previous', cycle: boolean): Promise<void> {
    const spec = this.spec
    const now = this.current()
    if (spec.variant === 'select') {
      const to = selectStep(spec, typeof now === 'string' ? now : '', direction, cycle)
      if (to === null) throw new InputWriteRefused('out-of-range', `no ${direction} option`)
      return this.hold(to)
    }
    if (spec.variant !== 'number') return
    const base = typeof now === 'number' ? now : spec.min
    const moved = direction === 'next' ? base + spec.step : base - spec.step
    if (moved > spec.max) {
      if (!cycle) throw new InputWriteRefused('out-of-range', `${moved} is above ${spec.max}`)
      return this.hold(spec.min)
    }
    if (moved < spec.min) {
      if (!cycle) throw new InputWriteRefused('out-of-range', `${moved} is below ${spec.min}`)
      return this.hold(spec.max)
    }
    return this.hold(moved)
  }

  private async edge(which: 'first' | 'last'): Promise<void> {
    const spec = this.spec
    if (spec.variant === 'select') {
      const to = which === 'first' ? spec.options[0] : spec.options[spec.options.length - 1]
      if (to === undefined) throw new InputWriteRefused('not-an-option', 'the select has no option')
      return this.hold(to)
    }
    if (spec.variant === 'number') return this.hold(which === 'first' ? spec.min : spec.max)
  }

  /**
   * Seed the slice: the stored value, else `initial`. A store that cannot be
   * read leaves the slice as it is and is retried on the next apply — never
   * `initial` standing in for a value that was only unread (D49).
   */
  override async seedHeld(): Promise<void> {
    if (this.seeded) return
    let stored: unknown
    try {
      stored = await this.store.read(this.id)
    } catch (err: unknown) {
      this.ctx.logger.warn('input helper value could not be read — its slice is left as it is', {
        tags: { deviceId: this.id },
        meta: { error: errMsg(err) },
      })
      return
    }
    const value = storedInputValue(this.spec, stored) ?? initialInputValue(this.spec)
    this.seeded = true
    // A held value needs no source, so no runtime ever answers this device's
    // status: the first successful read is the answer, or it stays unknown.
    this.setAvailable(true)
    if (this.current() === value) return
    this.publish(value)
  }
}

function controlKindOf(spec: InputHelperSpec): string {
  return spec.variant === 'number' ? 'numeric' : spec.variant
}

/** The class the kernel builds a declared input helper from: spec and store are the composer's. */
export function inputDeviceClass(
  spec: InputHelperSpec,
  store: InputValuePort,
): DeviceConstructor<InputComposedDevice> {
  return class extends InputComposedDevice {
    constructor(ctx: DeviceContext) {
      super(ctx, spec, store)
    }
  }
}
