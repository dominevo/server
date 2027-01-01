import {
  switchCapability,
  brightnessCapability,
  colorCapability,
  coverCapability,
  registerPowerSwitch,
  climateControlCapability,
  powerMeterCapability,
  contactCapability,
  motionCapability,
  temperatureSensorCapability,
  humiditySensorCapability,
  pressureSensorCapability,
  ambientLightSensorCapability,
  batteryCapability,
  buttonCapability,
  floodCapability,
  smokeCapability,
  carbonMonoxideCapability,
  airQualitySensorCapability,
  valveCapability,
  type ValveStatus,
  HvacModeSchema,
  type BatteryStatus,
  type ClimateControlStatus,
  type ColorStatus,
  type CoverStatus,
  type DeviceContext,
  type InferNativeProvider,
  type IDeviceRuntimeState,
  type PowerMeterStatus,
  type AmbientLightSensorStatus,
  type HumiditySensorStatus,
  type PressureSensorStatus,
  type TemperatureSensorStatus,
} from '@dominevo/types'
import { seedLevel } from '../matter-change-stamp.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'

/** Cold-start climate-control slice (no readings yet). */
const COLD_CLIMATE: ClimateControlStatus = {
  mode: 'off',
  availableModes: ['off', 'heat', 'cool', 'auto'],
  fanMode: '',
  availableFanModes: [],
  preset: '',
  availablePresets: [],
  target: null,
  targetHigh: null,
  targetLow: null,
  targetHumidity: null,
  currentTemp: null,
  currentHumidity: null,
  swingVertical: null,
  swingHorizontal: null,
  lastFetchedAt: 0,
}

/** Cold-start power-meter slice (no readings yet). */
const COLD_POWER: PowerMeterStatus = { lastFetchedAt: 0 }

/** What the simple cap registrations need from the behaviour that mounts them. */
export interface MatterCapEnv {
  readonly ctx: DeviceContext
  readonly runtimeState: IDeviceRuntimeState
  /** Invoke a cluster command on this endpoint via the live controller. */
  readonly invoke: (
    clusterId: number,
    commandName: string,
    args?: Record<string, unknown>,
  ) => Promise<unknown>
}

/**
 * The cap registrations that need nothing but the endpoint's address, its runtime state and
 * a way to invoke commands: actuators (switch, brightness, color, cover, climate, valve) and
 * read-only sensors. The lock, event-emitter and battery-fold logic stay with the behaviour.
 */
export class MatterCapRegistrar {
  readonly ctx: DeviceContext
  readonly runtimeState: IDeviceRuntimeState
  private readonly invoke: MatterCapEnv['invoke']

  constructor(env: MatterCapEnv) {
    this.ctx = env.ctx
    this.runtimeState = env.runtimeState
    this.invoke = env.invoke
  }

  registerSwitch(): void {
    const COLD = { on: false, lastChangedAt: 0 }
    const provider: InferNativeProvider<typeof switchCapability> = {
      getStatus: async () => this.runtimeState.getCapState<typeof COLD>('switch') ?? COLD,
      setState: async ({ on }) => {
        await this.invoke(MatterClusterId.OnOff, on ? 'on' : 'off')
        this.runtimeState.setCapState('switch', {
          on,
          lastChangedAt: Date.now(),
        })
      },
    }
    this.ctx.registerNativeCap(switchCapability, provider)
    seedLevel(this.runtimeState, 'switch', COLD)
  }

  registerBrightness(): void {
    const COLD = { level: 0, lastChangedAt: 0 }
    const provider: InferNativeProvider<typeof brightnessCapability> = {
      getStatus: async () => this.runtimeState.getCapState<typeof COLD>('brightness') ?? COLD,
      setBrightness: async ({ level: percentage }) => {
        // Matter LevelControl level is 0..254; scale the 0..100 percentage.
        const level = Math.round((Math.max(0, Math.min(100, percentage)) / 100) * 254)
        await this.invoke(MatterClusterId.LevelControl, 'moveToLevel', {
          level,
        })
        this.runtimeState.setCapState('brightness', {
          level: percentage,
          lastChangedAt: Date.now(),
        })
      },
    }
    this.ctx.registerNativeCap(brightnessCapability, provider)
    seedLevel(this.runtimeState, 'brightness', COLD)
  }

  registerColor(): void {
    const COLD: ColorStatus = {
      mode: 'rgb',
      rgb: { r: 0, g: 0, b: 0 },
      lastChangedAt: 0,
    }
    const provider: InferNativeProvider<typeof colorCapability> = {
      getStatus: async () => this.runtimeState.getCapState<ColorStatus>('color') ?? COLD,
      setColor: async ({ color }) => {
        // TODO(color): translate the cap's discriminated color union to the
        // matter.js ColorControl command (moveToColor / moveToColorTemperature).
        await this.invoke(MatterClusterId.ColorControl, 'moveToColor', {
          color,
        })
        this.runtimeState.setCapState('color', {
          ...COLD,
          lastChangedAt: Date.now(),
        })
      },
    }
    this.ctx.registerNativeCap(colorCapability, provider)
    seedLevel(this.runtimeState, 'color', COLD)
  }

  registerCover(): void {
    const COLD: CoverStatus = {
      state: 'closed',
      position: 0,
      tiltPosition: null,
      lastChangedAt: 0,
    }
    const provider: InferNativeProvider<typeof coverCapability> = {
      getStatus: async () => this.runtimeState.getCapState<CoverStatus>('cover') ?? COLD,
      open: async () => {
        await this.invoke(MatterClusterId.WindowCovering, 'upOrOpen')
        this.runtimeState.setCapState('cover', {
          ...COLD,
          state: 'open',
          position: 100,
          lastChangedAt: Date.now(),
        })
      },
      close: async () => {
        await this.invoke(MatterClusterId.WindowCovering, 'downOrClose')
        this.runtimeState.setCapState('cover', {
          ...COLD,
          state: 'closed',
          position: 0,
          lastChangedAt: Date.now(),
        })
      },
      stop: async () => {
        await this.invoke(MatterClusterId.WindowCovering, 'stopMotion')
      },
      setPosition: async ({ position }) => {
        // Matter lift percentage is 0..10000 (hundredths of a percent).
        const liftPercent100ths = Math.round(Math.max(0, Math.min(100, position)) * 100)
        await this.invoke(MatterClusterId.WindowCovering, 'goToLiftPercentage', {
          liftPercent100ths,
        })
        this.runtimeState.setCapState('cover', {
          ...COLD,
          state: 'open',
          position,
          lastChangedAt: Date.now(),
        })
      },
      setTiltPosition: async ({ tiltPosition }) => {
        const tiltPercent100ths = Math.round(Math.max(0, Math.min(100, tiltPosition)) * 100)
        await this.invoke(MatterClusterId.WindowCovering, 'goToTiltPercentage', {
          tiltPercent100ths,
        })
      },
    }
    this.ctx.registerNativeCap(coverCapability, provider)
    seedLevel(this.runtimeState, 'cover', COLD)
  }

  registerClimateControl(): void {
    const provider: InferNativeProvider<typeof climateControlCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<ClimateControlStatus>('climate-control') ?? COLD_CLIMATE,
      setMode: async ({ mode }) => {
        // Thermostat.SystemMode is a writable ATTRIBUTE, not a cluster command;
        // the v1 controller seam exposes commands only, so the write-back is
        // deferred. Record the requested mode; the next inbound SystemMode report
        // reconciles to the device's actual state.
        this.runtimeState.patchCapState('climate-control', {
          mode: HvacModeSchema.parse(mode),
          lastFetchedAt: Date.now(),
        })
      },
      setFanMode: async ({ fanMode }) => {
        // Matter exposes fan via the separate FanControl cluster (not modelled in
        // v1); record the requested mode so the UI reflects the intent.
        this.runtimeState.patchCapState('climate-control', {
          fanMode,
          lastFetchedAt: Date.now(),
        })
      },
      setPreset: async ({ preset }) => {
        this.runtimeState.patchCapState('climate-control', {
          preset,
          lastFetchedAt: Date.now(),
        })
      },
      setTarget: async ({ target }) => {
        // Matter sets thermostat setpoints by WRITING the OccupiedHeating/Cooling
        // Setpoint attribute (not a cluster command). The v1 controller seam
        // exposes outbound *commands* only, so the write-back is deferred; we
        // record the requested target so the UI reflects it and the next inbound
        // report reconciles to the device's actual value.
        this.runtimeState.patchCapState('climate-control', {
          target,
          lastFetchedAt: Date.now(),
        })
      },
      setTargetRange: async ({ targetLow, targetHigh }) => {
        this.runtimeState.patchCapState('climate-control', {
          targetLow,
          targetHigh,
          lastFetchedAt: Date.now(),
        })
      },
      setTargetHumidity: async ({ targetHumidity }) => {
        this.runtimeState.patchCapState('climate-control', {
          targetHumidity,
          lastFetchedAt: Date.now(),
        })
      },
      // Matter v1 seam does not model louver swing; the slice reports null on
      // both axes (no DeviceFeature advertised), so these setters reject.
      setSwingVertical: async () => {
        throw new Error('Matter endpoint: vertical swing not supported')
      },
      setSwingHorizontal: async () => {
        throw new Error('Matter endpoint: horizontal swing not supported')
      },
    }
    this.ctx.registerNativeCap(climateControlCapability, provider)
    registerPowerSwitch(this, climateControlCapability, provider)
    this.runtimeState.setCapState('climate-control', COLD_CLIMATE)
  }

  registerPowerMeter(): void {
    const provider: InferNativeProvider<typeof powerMeterCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<PowerMeterStatus>('power-meter') ?? COLD_POWER,
    }
    this.ctx.registerNativeCap(powerMeterCapability, provider)
    this.runtimeState.setCapState('power-meter', COLD_POWER)
  }

  registerButton(): void {
    const provider: InferNativeProvider<typeof buttonCapability> = {
      // A stateless Matter Switch endpoint has no command to invoke from the
      // controller side — pressing maps to nothing outbound (the device pushes
      // switch events inbound). TODO(button): forward inbound switch events to
      // the button's onEvent once attribute decoding is wired.
      press: async () => undefined,
    }
    this.ctx.registerNativeCap(buttonCapability, provider)
  }

  registerFlood(): void {
    const COLD = { flooded: false, lastChangedAt: 0 }
    const provider: InferNativeProvider<typeof floodCapability> = {
      getStatus: async () => this.runtimeState.getCapState<typeof COLD>('flood') ?? COLD,
    }
    this.ctx.registerNativeCap(floodCapability, provider)
    seedLevel(this.runtimeState, 'flood', COLD)
  }

  registerSmoke(): void {
    const COLD = { detected: false, lastChangedAt: 0 }
    const provider: InferNativeProvider<typeof smokeCapability> = {
      getStatus: async () => this.runtimeState.getCapState<typeof COLD>('smoke') ?? COLD,
    }
    this.ctx.registerNativeCap(smokeCapability, provider)
    seedLevel(this.runtimeState, 'smoke', COLD)
  }

  registerCarbonMonoxide(): void {
    const COLD = { detected: false, lastChangedAt: 0 }
    const provider: InferNativeProvider<typeof carbonMonoxideCapability> = {
      getStatus: async () => this.runtimeState.getCapState<typeof COLD>('carbon-monoxide') ?? COLD,
    }
    this.ctx.registerNativeCap(carbonMonoxideCapability, provider)
    seedLevel(this.runtimeState, 'carbon-monoxide', COLD)
  }

  registerAirQuality(): void {
    const COLD = { lastFetchedAt: 0 }
    const provider: InferNativeProvider<typeof airQualitySensorCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<typeof COLD>('air-quality-sensor') ?? COLD,
    }
    this.ctx.registerNativeCap(airQualitySensorCapability, provider)
    this.runtimeState.setCapState('air-quality-sensor', COLD)
  }

  registerValve(): void {
    const COLD: ValveStatus = {
      state: 'closed',
      position: null,
      lastChangedAt: 0,
    }
    const move = async (
      command: 'open' | 'close',
      pending: 'opening' | 'closing',
    ): Promise<void> => {
      const previous = this.runtimeState.getCapState<ValveStatus>('valve') ?? COLD
      this.runtimeState.setCapState('valve', {
        ...previous,
        state: pending,
        lastChangedAt: Date.now(),
      })
      try {
        await this.invoke(MatterClusterId.ValveConfigurationAndControl, command)
      } catch (err) {
        this.runtimeState.setCapState('valve', previous)
        throw err
      }
    }
    const provider: InferNativeProvider<typeof valveCapability> = {
      getStatus: async () => this.runtimeState.getCapState<ValveStatus>('valve') ?? COLD,
      open: async () => move('open', 'opening'),
      close: async () => move('close', 'closing'),
      // Matter's valve cluster has open and close only; there is nothing to stop.
      stop: async () => {
        throw new Error('matter-broker: a Matter valve cannot be stopped mid-travel')
      },
    }
    this.ctx.registerNativeCap(valveCapability, provider)
    seedLevel(this.runtimeState, 'valve', COLD)
  }

  registerContact(): void {
    const COLD = { entryOpen: false, lastChangedAt: 0 }
    const provider: InferNativeProvider<typeof contactCapability> = {
      getStatus: async () => this.runtimeState.getCapState<typeof COLD>('contact') ?? COLD,
    }
    this.ctx.registerNativeCap(contactCapability, provider)
    seedLevel(this.runtimeState, 'contact', COLD)
  }

  registerMotion(): void {
    const COLD = {
      detected: false,
      lastDetectedAt: null,
      autoClearAfterMs: null,
    }
    const provider: InferNativeProvider<typeof motionCapability> = {
      getStatus: async () => this.runtimeState.getCapState<typeof COLD>('motion') ?? COLD,
      isDetected: async () =>
        this.runtimeState.getCapState<typeof COLD>('motion')?.detected ?? false,
    }
    this.ctx.registerNativeCap(motionCapability, provider)
    // No placeholder is written: motion has no stamp that marks one, so a written `false` would
    // read as a level, and the first real `true` as a rise. A restored slice stays as it is.
  }

  registerTemperatureSensor(): void {
    const COLD: TemperatureSensorStatus = { temperature: null, lastFetchedAt: 0 }
    const provider: InferNativeProvider<typeof temperatureSensorCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<typeof COLD>('temperature-sensor') ?? COLD,
    }
    this.ctx.registerNativeCap(temperatureSensorCapability, provider)
    this.runtimeState.setCapState('temperature-sensor', COLD)
  }

  registerHumiditySensor(): void {
    const COLD: HumiditySensorStatus = { humidity: null, lastFetchedAt: 0 }
    const provider: InferNativeProvider<typeof humiditySensorCapability> = {
      getStatus: async () => this.runtimeState.getCapState<typeof COLD>('humidity-sensor') ?? COLD,
    }
    this.ctx.registerNativeCap(humiditySensorCapability, provider)
    this.runtimeState.setCapState('humidity-sensor', COLD)
  }

  registerPressureSensor(): void {
    const COLD: PressureSensorStatus = { pressure: null, lastFetchedAt: 0 }
    const provider: InferNativeProvider<typeof pressureSensorCapability> = {
      getStatus: async () => this.runtimeState.getCapState<typeof COLD>('pressure-sensor') ?? COLD,
    }
    this.ctx.registerNativeCap(pressureSensorCapability, provider)
    this.runtimeState.setCapState('pressure-sensor', COLD)
  }

  registerAmbientLightSensor(): void {
    const COLD: AmbientLightSensorStatus = { illuminance: null, lastFetchedAt: 0 }
    const provider: InferNativeProvider<typeof ambientLightSensorCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<typeof COLD>('ambient-light-sensor') ?? COLD,
    }
    this.ctx.registerNativeCap(ambientLightSensorCapability, provider)
    this.runtimeState.setCapState('ambient-light-sensor', COLD)
  }

  registerBattery(): void {
    const COLD: BatteryStatus = {
      // Unknown until the node reports — 0 would read as a flat battery (D315).
      level: null,
      charging: 'unknown',
      sleeping: false,
      lastUpdated: 0,
    }
    const provider: InferNativeProvider<typeof batteryCapability> = {
      getStatus: async () => this.runtimeState.getCapState<BatteryStatus>('battery') ?? COLD,
    }
    this.ctx.registerNativeCap(batteryCapability, provider)
    this.runtimeState.setCapState('battery', COLD)
  }
}
