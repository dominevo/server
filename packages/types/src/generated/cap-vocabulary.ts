// AUTO-GENERATED — do not edit manually.
// Regenerate with: npx tsx scripts/generate-cap-vocabulary.ts
/* eslint-disable */

import { DeviceRole, DeviceType } from '../device/device-type.js'
import type { CapVocabularyMap } from '../device/cap-vocabulary/types.js'
import { EventCategory } from '../enums/event-category.js'

/**
 * THE cap vocabulary (D920), projected from the declarations of every
 * `*.cap.ts` (D1050): 276 caps (116 device, 160 system).
 * Device caps in their declared picker order, then system caps by name.
 */
export const CAP_VOCABULARY: CapVocabularyMap = {
  'switch': {
    scope: 'device',
    noun: { key: 'caps:switch.noun', en: 'Switch' },
    actions: [
      {
        id: 'switch.on',
        method: 'setState',
        label: { key: 'caps:switch.actions.switch.on.label', en: 'Turn on' },
        phrase: { key: 'caps:switch.actions.switch.on.phrase', en: 'Turn on {device}' },
        icon: 'power',
        args: { on: true },
        effect: { field: 'on', value: true },
        offeredWhen: { method: 'getOptions', field: 'supportsSetState' },
      },
      {
        id: 'switch.off',
        method: 'setState',
        label: { key: 'caps:switch.actions.switch.off.label', en: 'Turn off' },
        phrase: { key: 'caps:switch.actions.switch.off.phrase', en: 'Turn off {device}' },
        icon: 'power-off',
        args: { on: false },
        effect: { field: 'on', value: false },
        offeredWhen: { method: 'getOptions', field: 'supportsSetState' },
      },
      {
        id: 'switch.toggle',
        method: 'toggle',
        label: { key: 'caps:switch.actions.switch.toggle.label', en: 'Toggle' },
        phrase: { key: 'caps:switch.actions.switch.toggle.phrase', en: 'Toggle {device}' },
        icon: 'toggle-right',
        sideEffects: [{ field: 'on', negate: true }],
        offeredWhen: { method: 'getOptions', field: 'supportsSetState' },
      },
    ],
    notOperatorFacing: {
      powerCycle: 'a power cycle is the forced restart of the device the switch powers (power-source), never a step of its own',
    },
    state: [
      {
        kind: 'boolean',
        field: 'on',
        label: { key: 'caps:switch.state.on.label', en: 'On' },
        whenTrue: { key: 'caps:switch.state.on.whenTrue', en: 'When {device} turns on' },
        whenFalse: { key: 'caps:switch.state.on.whenFalse', en: 'When {device} turns off' },
        icon: 'power',
      },
    ],
    events: {
      onStateChanged: {
        notOperatorFacing: 'the `on` state trigger phrases both edges of this change',
      },
    },
    overrides: {
      byType: {
        [DeviceType.Siren]: {
          actions: {
            'switch.on': {
              label: {
                key: 'caps:switch.overrides.byType.siren.actions.switch.on.label',
                en: 'Sound',
              },
              phrase: {
                key: 'caps:switch.overrides.byType.siren.actions.switch.on.phrase',
                en: 'Sound {device}',
              },
              icon: 'siren',
            },
            'switch.off': {
              label: {
                key: 'caps:switch.overrides.byType.siren.actions.switch.off.label',
                en: 'Silence',
              },
              phrase: {
                key: 'caps:switch.overrides.byType.siren.actions.switch.off.phrase',
                en: 'Silence {device}',
              },
              icon: 'volume-x',
            },
          },
          state: {
            on: {
              label: { key: 'caps:switch.overrides.byType.siren.state.on.label', en: 'Sounding' },
              whenTrue: {
                key: 'caps:switch.overrides.byType.siren.state.on.whenTrue',
                en: 'When {device} starts sounding',
              },
              whenFalse: {
                key: 'caps:switch.overrides.byType.siren.state.on.whenFalse',
                en: 'When {device} falls silent',
              },
              icon: 'siren',
            },
          },
        },
        [DeviceType.Light]: {
          actions: { 'switch.on': { icon: 'lightbulb' }, 'switch.off': { icon: 'lightbulb-off' } },
          state: { on: { icon: 'lightbulb' } },
        },
      },
      byRole: {
        [DeviceRole.Siren]: {
          actions: {
            'switch.on': {
              label: {
                key: 'caps:switch.overrides.byRole.siren.actions.switch.on.label',
                en: 'Sound',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.siren.actions.switch.on.phrase',
                en: 'Sound {device}',
              },
              icon: 'siren',
            },
            'switch.off': {
              label: {
                key: 'caps:switch.overrides.byRole.siren.actions.switch.off.label',
                en: 'Silence',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.siren.actions.switch.off.phrase',
                en: 'Silence {device}',
              },
              icon: 'volume-x',
            },
          },
          state: {
            on: {
              label: { key: 'caps:switch.overrides.byRole.siren.state.on.label', en: 'Sounding' },
              whenTrue: {
                key: 'caps:switch.overrides.byRole.siren.state.on.whenTrue',
                en: 'When {device} starts sounding',
              },
              whenFalse: {
                key: 'caps:switch.overrides.byRole.siren.state.on.whenFalse',
                en: 'When {device} falls silent',
              },
              icon: 'siren',
            },
          },
        },
        [DeviceRole.Floodlight]: {
          actions: { 'switch.on': { icon: 'lightbulb' }, 'switch.off': { icon: 'lightbulb-off' } },
          state: { on: { icon: 'lightbulb' } },
        },
        [DeviceRole.Spotlight]: {
          actions: { 'switch.on': { icon: 'lightbulb' }, 'switch.off': { icon: 'lightbulb-off' } },
          state: { on: { icon: 'lightbulb' } },
        },
        [DeviceRole.SwitchLight]: {
          actions: { 'switch.on': { icon: 'lightbulb' }, 'switch.off': { icon: 'lightbulb-off' } },
          state: { on: { icon: 'lightbulb' } },
        },
        [DeviceRole.Chime]: {
          actions: {
            'switch.on': {
              label: {
                key: 'caps:switch.overrides.byRole.chime.actions.switch.on.label',
                en: 'Enable chime',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.chime.actions.switch.on.phrase',
                en: 'Enable the chime {device}',
              },
              icon: 'bell',
            },
            'switch.off': {
              label: {
                key: 'caps:switch.overrides.byRole.chime.actions.switch.off.label',
                en: 'Mute chime',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.chime.actions.switch.off.phrase',
                en: 'Mute the chime {device}',
              },
              icon: 'bell-off',
            },
          },
        },
        [DeviceRole.PirSensor]: {
          actions: {
            'switch.on': {
              label: {
                key: 'caps:switch.overrides.byRole.pir-sensor.actions.switch.on.label',
                en: 'Arm PIR',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.pir-sensor.actions.switch.on.phrase',
                en: 'Arm the PIR sensor {device}',
              },
              icon: 'radar',
            },
            'switch.off': {
              label: {
                key: 'caps:switch.overrides.byRole.pir-sensor.actions.switch.off.label',
                en: 'Disarm PIR',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.pir-sensor.actions.switch.off.phrase',
                en: 'Disarm the PIR sensor {device}',
              },
              icon: 'radar',
            },
          },
        },
        [DeviceRole.Nightvision]: {
          actions: {
            'switch.on': {
              label: {
                key: 'caps:switch.overrides.byRole.nightvision.actions.switch.on.label',
                en: 'Night vision on',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.nightvision.actions.switch.on.phrase',
                en: 'Turn on night vision on {device}',
              },
              icon: 'moon',
            },
            'switch.off': {
              label: {
                key: 'caps:switch.overrides.byRole.nightvision.actions.switch.off.label',
                en: 'Night vision off',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.nightvision.actions.switch.off.phrase',
                en: 'Turn off night vision on {device}',
              },
              icon: 'sun',
            },
          },
        },
        [DeviceRole.PrivacyMask]: {
          actions: {
            'switch.on': {
              label: {
                key: 'caps:switch.overrides.byRole.privacy-mask.actions.switch.on.label',
                en: 'Privacy on',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.privacy-mask.actions.switch.on.phrase',
                en: 'Turn on privacy on {device}',
              },
              icon: 'eye-off',
            },
            'switch.off': {
              label: {
                key: 'caps:switch.overrides.byRole.privacy-mask.actions.switch.off.label',
                en: 'Privacy off',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.privacy-mask.actions.switch.off.phrase',
                en: 'Turn off privacy on {device}',
              },
              icon: 'eye',
            },
          },
        },
        [DeviceRole.Autotrack]: {
          actions: {
            'switch.on': {
              label: {
                key: 'caps:switch.overrides.byRole.autotrack.actions.switch.on.label',
                en: 'Autotrack on',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.autotrack.actions.switch.on.phrase',
                en: 'Start autotracking on {device}',
              },
              icon: 'crosshair',
            },
            'switch.off': {
              label: {
                key: 'caps:switch.overrides.byRole.autotrack.actions.switch.off.label',
                en: 'Autotrack off',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.autotrack.actions.switch.off.phrase',
                en: 'Stop autotracking on {device}',
              },
              icon: 'crosshair',
            },
          },
        },
        [DeviceRole.Outlet]: {
          actions: { 'switch.on': { icon: 'plug-zap' }, 'switch.off': { icon: 'plug' } },
          state: { on: { icon: 'plug-zap' } },
        },
        [DeviceRole.PoePort]: {
          actions: {
            'switch.on': {
              label: {
                key: 'caps:switch.overrides.byRole.poe-port.actions.switch.on.label',
                en: 'Power on',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.poe-port.actions.switch.on.phrase',
                en: 'Power on {device}',
              },
              icon: 'plug-zap',
            },
            'switch.off': {
              label: {
                key: 'caps:switch.overrides.byRole.poe-port.actions.switch.off.label',
                en: 'Power off',
              },
              phrase: {
                key: 'caps:switch.overrides.byRole.poe-port.actions.switch.off.phrase',
                en: 'Power off {device}',
              },
              icon: 'unplug',
            },
          },
          state: {
            on: {
              label: { key: 'caps:switch.overrides.byRole.poe-port.state.on.label', en: 'Powered' },
              whenTrue: {
                key: 'caps:switch.overrides.byRole.poe-port.state.on.whenTrue',
                en: 'When {device} is powered',
              },
              whenFalse: {
                key: 'caps:switch.overrides.byRole.poe-port.state.on.whenFalse',
                en: 'When {device} loses power',
              },
              icon: 'plug-zap',
            },
          },
        },
      },
    },
  },
  'brightness': {
    scope: 'device',
    noun: { key: 'caps:brightness.noun', en: 'Brightness' },
    actions: [
      {
        id: 'brightness.full',
        method: 'setBrightness',
        label: { key: 'caps:brightness.actions.brightness.full.label', en: 'Full brightness' },
        phrase: {
          key: 'caps:brightness.actions.brightness.full.phrase',
          en: 'Set {device} to full brightness',
        },
        icon: 'sun',
        args: { level: 100 },
        effect: { field: 'level', value: 100 },
      },
      {
        id: 'brightness.half',
        method: 'setBrightness',
        label: { key: 'caps:brightness.actions.brightness.half.label', en: 'Half brightness' },
        phrase: {
          key: 'caps:brightness.actions.brightness.half.phrase',
          en: 'Dim {device} to half',
        },
        icon: 'sun-dim',
        args: { level: 50 },
        effect: { field: 'level', value: 50 },
      },
      {
        id: 'brightness.off',
        method: 'setBrightness',
        label: { key: 'caps:brightness.actions.brightness.off.label', en: 'Brightness off' },
        phrase: { key: 'caps:brightness.actions.brightness.off.phrase', en: 'Dim {device} to zero' },
        icon: 'lightbulb-off',
        args: { level: 0 },
        effect: { field: 'level', value: 0 },
      },
      {
        id: 'brightness.set',
        method: 'setBrightness',
        label: { key: 'caps:brightness.actions.brightness.set.label', en: 'Set brightness' },
        phrase: {
          key: 'caps:brightness.actions.brightness.set.phrase',
          en: 'Set the brightness of {device} to {level}',
        },
        icon: 'sun-medium',
        openArgs: [
          {
            key: 'level',
            label: {
              key: 'caps:brightness.actions.brightness.set.openArgs.level.label',
              en: 'Percentage',
            },
            offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
          },
        ],
        effect: { field: 'level', fromArg: 'level' },
      },
      {
        id: 'brightness.step',
        method: 'stepBrightness',
        label: { key: 'caps:brightness.actions.brightness.step.label', en: 'Change brightness by' },
        phrase: {
          key: 'caps:brightness.actions.brightness.step.phrase',
          en: 'Change the brightness of {device} by {delta}',
        },
        icon: 'sun-medium',
        openArgs: [
          {
            key: 'delta',
            label: {
              key: 'caps:brightness.actions.brightness.step.openArgs.delta.label',
              en: 'Change (percentage points)',
            },
            offer: { kind: 'number', min: -100, max: 100, step: 5, unit: '%' },
          },
        ],
      },
      {
        id: 'brightness.up',
        method: 'stepBrightness',
        label: { key: 'caps:brightness.actions.brightness.up.label', en: 'Brighter' },
        phrase: {
          key: 'caps:brightness.actions.brightness.up.phrase',
          en: 'Make {device} brighter',
        },
        icon: 'sun',
        args: { delta: 10 },
      },
      {
        id: 'brightness.down',
        method: 'stepBrightness',
        label: { key: 'caps:brightness.actions.brightness.down.label', en: 'Dimmer' },
        phrase: {
          key: 'caps:brightness.actions.brightness.down.phrase',
          en: 'Make {device} dimmer',
        },
        icon: 'sun-dim',
        args: { delta: -10 },
      },
    ],
    state: [
      {
        kind: 'numeric',
        field: 'level',
        quantity: { key: 'caps:brightness.state.level.quantity', en: 'the brightness' },
        label: { key: 'caps:brightness.state.level.label', en: 'Brightness' },
        unit: '%',
        icon: 'sun',
      },
    ],
    events: {
      onBrightnessChanged: { notOperatorFacing: 'the `level` state trigger reads the same change' },
    },
  },
  'color': {
    scope: 'device',
    noun: { key: 'caps:color.noun', en: 'Colour' },
    actions: [
      {
        id: 'color.warmWhite',
        method: 'setColor',
        label: { key: 'caps:color.actions.color.warmWhite.label', en: 'Warm white' },
        phrase: {
          key: 'caps:color.actions.color.warmWhite.phrase',
          en: 'Set {device} to warm white',
        },
        icon: 'sun',
        args: { color: { mode: 'mired', colorTemperature: 370 } },
      },
      {
        id: 'color.coolWhite',
        method: 'setColor',
        label: { key: 'caps:color.actions.color.coolWhite.label', en: 'Cool white' },
        phrase: {
          key: 'caps:color.actions.color.coolWhite.phrase',
          en: 'Set {device} to cool white',
        },
        icon: 'snowflake',
        args: { color: { mode: 'mired', colorTemperature: 200 } },
      },
      {
        id: 'color.red',
        method: 'setColor',
        label: { key: 'caps:color.actions.color.red.label', en: 'Red' },
        phrase: { key: 'caps:color.actions.color.red.phrase', en: 'Turn {device} red' },
        icon: 'palette',
        args: { color: { mode: 'rgb', rgb: { r: 255, g: 0, b: 0 } } },
      },
      {
        id: 'color.green',
        method: 'setColor',
        label: { key: 'caps:color.actions.color.green.label', en: 'Green' },
        phrase: { key: 'caps:color.actions.color.green.phrase', en: 'Turn {device} green' },
        icon: 'palette',
        args: { color: { mode: 'rgb', rgb: { r: 0, g: 255, b: 0 } } },
      },
      {
        id: 'color.blue',
        method: 'setColor',
        label: { key: 'caps:color.actions.color.blue.label', en: 'Blue' },
        phrase: { key: 'caps:color.actions.color.blue.phrase', en: 'Turn {device} blue' },
        icon: 'palette',
        args: { color: { mode: 'rgb', rgb: { r: 0, g: 0, b: 255 } } },
      },
    ],
    state: [
      {
        kind: 'enum',
        field: 'mode',
        label: { key: 'caps:color.state.mode.label', en: 'Colour mode' },
        values: [
          {
            value: 'rgb',
            label: { key: 'caps:color.state.mode.values.rgb.label', en: 'RGB colour' },
          },
          {
            value: 'hsv',
            label: { key: 'caps:color.state.mode.values.hsv.label', en: 'HSV colour' },
          },
          {
            value: 'mired',
            label: { key: 'caps:color.state.mode.values.mired.label', en: 'White temperature' },
          },
        ],
        icon: 'palette',
      },
    ],
    events: {
      onColorChanged: {
        notOperatorFacing: 'a colour change is read through the `mode` state trigger',
      },
    },
  },
  'cover': {
    scope: 'device',
    noun: { key: 'caps:cover.noun', en: 'Cover' },
    actions: [
      {
        id: 'cover.open',
        method: 'open',
        label: { key: 'caps:cover.actions.cover.open.label', en: 'Open' },
        phrase: { key: 'caps:cover.actions.cover.open.phrase', en: 'Open {device}' },
        icon: 'arrow-up-to-line',
        effect: { field: 'state', value: 'open' },
      },
      {
        id: 'cover.close',
        method: 'close',
        label: { key: 'caps:cover.actions.cover.close.label', en: 'Close' },
        phrase: { key: 'caps:cover.actions.cover.close.phrase', en: 'Close {device}' },
        icon: 'arrow-down-to-line',
        effect: { field: 'state', value: 'closed' },
      },
      {
        id: 'cover.stop',
        method: 'stop',
        label: { key: 'caps:cover.actions.cover.stop.label', en: 'Stop' },
        phrase: { key: 'caps:cover.actions.cover.stop.phrase', en: 'Stop {device}' },
        icon: 'square',
      },
      {
        id: 'cover.position',
        method: 'setPosition',
        label: { key: 'caps:cover.actions.cover.position.label', en: 'Set position' },
        phrase: {
          key: 'caps:cover.actions.cover.position.phrase',
          en: 'Move {device} to {position} open',
        },
        icon: 'blinds',
        openArgs: [
          {
            key: 'position',
            label: {
              key: 'caps:cover.actions.cover.position.openArgs.position.label',
              en: 'Position',
            },
            offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
          },
        ],
        effect: { field: 'position', fromArg: 'position' },
      },
      {
        id: 'cover.tilt',
        method: 'setTiltPosition',
        label: { key: 'caps:cover.actions.cover.tilt.label', en: 'Set tilt' },
        phrase: {
          key: 'caps:cover.actions.cover.tilt.phrase',
          en: 'Tilt {device} to {tiltPosition}',
        },
        icon: 'blinds',
        openArgs: [
          {
            key: 'tiltPosition',
            label: { key: 'caps:cover.actions.cover.tilt.openArgs.tiltPosition.label', en: 'Tilt' },
            offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
          },
        ],
        effect: { field: 'tiltPosition', fromArg: 'tiltPosition' },
      },
    ],
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: { key: 'caps:cover.state.state.label', en: 'State' },
        values: [
          {
            value: 'open',
            label: { key: 'caps:cover.state.state.values.open.label', en: 'Open' },
            phrase: {
              key: 'caps:cover.state.state.values.open.phrase',
              en: 'When {device} is fully open',
            },
          },
          {
            value: 'opening',
            label: { key: 'caps:cover.state.state.values.opening.label', en: 'Opening' },
            phrase: {
              key: 'caps:cover.state.state.values.opening.phrase',
              en: 'When {device} starts opening',
            },
          },
          {
            value: 'closing',
            label: { key: 'caps:cover.state.state.values.closing.label', en: 'Closing' },
            phrase: {
              key: 'caps:cover.state.state.values.closing.phrase',
              en: 'When {device} starts closing',
            },
          },
          {
            value: 'closed',
            label: { key: 'caps:cover.state.state.values.closed.label', en: 'Closed' },
            phrase: {
              key: 'caps:cover.state.state.values.closed.phrase',
              en: 'When {device} is fully closed',
            },
          },
          {
            value: 'stopped',
            label: { key: 'caps:cover.state.state.values.stopped.label', en: 'Stopped' },
            phrase: {
              key: 'caps:cover.state.state.values.stopped.phrase',
              en: 'When {device} stops part-way',
            },
          },
        ],
        icon: 'blinds',
      },
      {
        kind: 'numeric',
        field: 'position',
        quantity: { key: 'caps:cover.state.position.quantity', en: 'the opening' },
        label: { key: 'caps:cover.state.position.label', en: 'Position' },
        unit: '%',
        icon: 'blinds',
      },
    ],
    overrides: {
      byRole: {
        [DeviceRole.CoverGarage]: {
          actions: {
            'cover.open': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-garage.actions.cover.open.phrase',
                en: 'Open the garage door {device}',
              },
              icon: 'warehouse',
            },
            'cover.close': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-garage.actions.cover.close.phrase',
                en: 'Close the garage door {device}',
              },
              icon: 'warehouse',
            },
          },
        },
        [DeviceRole.CoverGate]: {
          actions: {
            'cover.open': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-gate.actions.cover.open.phrase',
                en: 'Open the gate {device}',
              },
              icon: 'fence',
            },
            'cover.close': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-gate.actions.cover.close.phrase',
                en: 'Close the gate {device}',
              },
              icon: 'fence',
            },
          },
        },
        [DeviceRole.CoverDoor]: {
          actions: {
            'cover.open': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-door.actions.cover.open.phrase',
                en: 'Open the door {device}',
              },
              icon: 'door-open',
            },
            'cover.close': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-door.actions.cover.close.phrase',
                en: 'Close the door {device}',
              },
              icon: 'door-closed',
            },
          },
        },
        [DeviceRole.CoverWindow]: {
          actions: {
            'cover.open': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-window.actions.cover.open.phrase',
                en: 'Open the window {device}',
              },
              icon: 'app-window',
            },
            'cover.close': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-window.actions.cover.close.phrase',
                en: 'Close the window {device}',
              },
              icon: 'app-window',
            },
          },
        },
        [DeviceRole.CoverShutter]: {
          actions: {
            'cover.open': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-shutter.actions.cover.open.phrase',
                en: 'Raise the shutter {device}',
              },
            },
            'cover.close': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-shutter.actions.cover.close.phrase',
                en: 'Lower the shutter {device}',
              },
            },
          },
        },
        [DeviceRole.CoverAwning]: {
          actions: {
            'cover.open': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-awning.actions.cover.open.phrase',
                en: 'Extend the awning {device}',
              },
            },
            'cover.close': {
              phrase: {
                key: 'caps:cover.overrides.byRole.cover-awning.actions.cover.close.phrase',
                en: 'Retract the awning {device}',
              },
            },
          },
        },
      },
    },
  },
  'valve': {
    scope: 'device',
    noun: { key: 'caps:valve.noun', en: 'Valve' },
    actions: [
      {
        id: 'valve.open',
        method: 'open',
        label: { key: 'caps:valve.actions.valve.open.label', en: 'Open valve' },
        phrase: { key: 'caps:valve.actions.valve.open.phrase', en: 'Open {device}' },
        icon: 'droplets',
        effect: { field: 'state', value: 'open' },
      },
      {
        id: 'valve.close',
        method: 'close',
        label: { key: 'caps:valve.actions.valve.close.label', en: 'Close valve' },
        phrase: { key: 'caps:valve.actions.valve.close.phrase', en: 'Close {device}' },
        icon: 'droplet-off',
        effect: { field: 'state', value: 'closed' },
      },
      {
        id: 'valve.stop',
        method: 'stop',
        label: { key: 'caps:valve.actions.valve.stop.label', en: 'Stop valve' },
        phrase: { key: 'caps:valve.actions.valve.stop.phrase', en: 'Stop {device}' },
        icon: 'square',
      },
      {
        id: 'valve.position',
        method: 'setPosition',
        label: { key: 'caps:valve.actions.valve.position.label', en: 'Set opening' },
        phrase: {
          key: 'caps:valve.actions.valve.position.phrase',
          en: 'Open {device} to {position}',
        },
        icon: 'droplets',
        openArgs: [
          {
            key: 'position',
            label: {
              key: 'caps:valve.actions.valve.position.openArgs.position.label',
              en: 'Opening',
            },
            offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
          },
        ],
        effect: { field: 'position', fromArg: 'position' },
      },
    ],
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: { key: 'caps:valve.state.state.label', en: 'State' },
        values: [
          {
            value: 'open',
            label: { key: 'caps:valve.state.state.values.open.label', en: 'Open' },
            phrase: {
              key: 'caps:valve.state.state.values.open.phrase',
              en: 'When {device} is fully open',
            },
          },
          {
            value: 'opening',
            label: { key: 'caps:valve.state.state.values.opening.label', en: 'Opening' },
            phrase: {
              key: 'caps:valve.state.state.values.opening.phrase',
              en: 'When {device} starts opening',
            },
          },
          {
            value: 'closing',
            label: { key: 'caps:valve.state.state.values.closing.label', en: 'Closing' },
            phrase: {
              key: 'caps:valve.state.state.values.closing.phrase',
              en: 'When {device} starts closing',
            },
          },
          {
            value: 'closed',
            label: { key: 'caps:valve.state.state.values.closed.label', en: 'Closed' },
            phrase: {
              key: 'caps:valve.state.state.values.closed.phrase',
              en: 'When {device} is fully closed',
            },
          },
          {
            value: 'stopped',
            label: { key: 'caps:valve.state.state.values.stopped.label', en: 'Stopped' },
            phrase: {
              key: 'caps:valve.state.state.values.stopped.phrase',
              en: 'When {device} stops part-way',
            },
          },
        ],
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'position',
        quantity: { key: 'caps:valve.state.position.quantity', en: 'the opening' },
        label: { key: 'caps:valve.state.position.label', en: 'Opening' },
        unit: '%',
        icon: 'droplets',
      },
    ],
  },
  'power-source': {
    scope: 'device',
    noun: { key: 'caps:power-source.noun', en: 'Power source' },
    actions: [
      {
        id: 'powerSource.on',
        method: 'powerOn',
        label: { key: 'caps:power-source.actions.powerSource.on.label', en: 'Power on' },
        phrase: { key: 'caps:power-source.actions.powerSource.on.phrase', en: 'Power on {device}' },
        icon: 'power',
        offeredWhen: { method: 'getStatus', field: 'switchSettable' },
      },
      {
        id: 'powerSource.off',
        method: 'powerOff',
        label: { key: 'caps:power-source.actions.powerSource.off.label', en: 'Power off' },
        phrase: {
          key: 'caps:power-source.actions.powerSource.off.phrase',
          en: 'Cut the power of {device}',
        },
        icon: 'power-off',
        offeredWhen: { method: 'getStatus', field: 'switchSettable' },
      },
      {
        id: 'powerSource.forceRestart',
        method: 'forceRestart',
        label: {
          key: 'caps:power-source.actions.powerSource.forceRestart.label',
          en: 'Force restart',
        },
        phrase: {
          key: 'caps:power-source.actions.powerSource.forceRestart.phrase',
          en: 'Force restart {device} by cutting its power',
        },
        icon: 'refresh-cw',
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'switchOn',
        label: { key: 'caps:power-source.state.switchOn.label', en: 'Power switch on' },
        whenTrue: {
          key: 'caps:power-source.state.switchOn.whenTrue',
          en: 'When the power of {device} comes on',
        },
        whenFalse: {
          key: 'caps:power-source.state.switchOn.whenFalse',
          en: 'When the power of {device} is cut',
        },
        icon: 'power',
      },
    ],
  },
  'lock-control': {
    scope: 'device',
    noun: { key: 'caps:lock-control.noun', en: 'Lock' },
    actions: [
      {
        id: 'lock.lock',
        method: 'lock',
        label: { key: 'caps:lock-control.actions.lock.lock.label', en: 'Lock' },
        phrase: { key: 'caps:lock-control.actions.lock.lock.phrase', en: 'Lock {device}' },
        icon: 'lock',
        openArgs: [
          {
            key: 'code',
            label: {
              key: 'caps:lock-control.actions.lock.lock.openArgs.code.label',
              en: 'PIN code',
            },
            offer: { kind: 'text', secret: true },
            optional: true,
          },
        ],
        effect: { field: 'state', value: 'locked' },
        hold: {
          effects: [
            { field: 'state', value: 'locking', when: { field: 'state', notIn: ['locked'] } },
          ],
        },
      },
      {
        id: 'lock.unlock',
        method: 'unlock',
        label: { key: 'caps:lock-control.actions.lock.unlock.label', en: 'Unlock' },
        phrase: { key: 'caps:lock-control.actions.lock.unlock.phrase', en: 'Unlock {device}' },
        icon: 'lock-open',
        openArgs: [
          {
            key: 'code',
            label: {
              key: 'caps:lock-control.actions.lock.unlock.openArgs.code.label',
              en: 'PIN code',
            },
            offer: { kind: 'text', secret: true },
            optional: true,
          },
        ],
        effect: { field: 'state', value: 'unlocked' },
        hold: {
          effects: [
            { field: 'state', value: 'unlocking', when: { field: 'state', notIn: ['unlocked'] } },
          ],
        },
      },
      {
        id: 'lock.open',
        method: 'open',
        label: { key: 'caps:lock-control.actions.lock.open.label', en: 'Open latch' },
        phrase: {
          key: 'caps:lock-control.actions.lock.open.phrase',
          en: 'Release the latch of {device}',
        },
        icon: 'door-open',
      },
    ],
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: { key: 'caps:lock-control.state.state.label', en: 'Lock state' },
        values: [
          {
            value: 'locked',
            label: { key: 'caps:lock-control.state.state.values.locked.label', en: 'Locked' },
            phrase: {
              key: 'caps:lock-control.state.state.values.locked.phrase',
              en: 'When {device} locks',
            },
          },
          {
            value: 'unlocked',
            label: { key: 'caps:lock-control.state.state.values.unlocked.label', en: 'Unlocked' },
            phrase: {
              key: 'caps:lock-control.state.state.values.unlocked.phrase',
              en: 'When {device} unlocks',
            },
          },
          {
            value: 'locking',
            label: { key: 'caps:lock-control.state.state.values.locking.label', en: 'Locking' },
            phrase: {
              key: 'caps:lock-control.state.state.values.locking.phrase',
              en: 'When {device} starts locking',
            },
          },
          {
            value: 'unlocking',
            label: { key: 'caps:lock-control.state.state.values.unlocking.label', en: 'Unlocking' },
            phrase: {
              key: 'caps:lock-control.state.state.values.unlocking.phrase',
              en: 'When {device} starts unlocking',
            },
          },
          {
            value: 'jammed',
            label: { key: 'caps:lock-control.state.state.values.jammed.label', en: 'Jammed' },
            phrase: {
              key: 'caps:lock-control.state.state.values.jammed.phrase',
              en: 'When {device} jams',
            },
          },
          {
            value: 'door-open',
            label: { key: 'caps:lock-control.state.state.values.door-open.label', en: 'Door open' },
            phrase: {
              key: 'caps:lock-control.state.state.values.door-open.phrase',
              en: 'When the door of {device} opens',
            },
          },
        ],
        icon: 'lock',
      },
    ],
  },
  'lock-credentials': {
    scope: 'device',
    noun: { key: 'caps:lock-credentials.noun', en: 'Lock users' },
  },
  'climate-control': {
    scope: 'device',
    noun: { key: 'caps:climate-control.noun', en: 'Climate' },
    actions: [
      {
        id: 'climate.off',
        method: 'setMode',
        label: { key: 'caps:climate-control.actions.climate.off.label', en: 'Climate off' },
        phrase: { key: 'caps:climate-control.actions.climate.off.phrase', en: 'Turn off {device}' },
        icon: 'power-off',
        args: { mode: 'off' },
        effect: { field: 'mode', value: 'off' },
      },
      {
        id: 'climate.heat',
        method: 'setMode',
        label: { key: 'caps:climate-control.actions.climate.heat.label', en: 'Heat' },
        phrase: {
          key: 'caps:climate-control.actions.climate.heat.phrase',
          en: 'Set {device} to heat',
        },
        icon: 'flame',
        args: { mode: 'heat' },
        effect: { field: 'mode', value: 'heat' },
      },
      {
        id: 'climate.cool',
        method: 'setMode',
        label: { key: 'caps:climate-control.actions.climate.cool.label', en: 'Cool' },
        phrase: {
          key: 'caps:climate-control.actions.climate.cool.phrase',
          en: 'Set {device} to cool',
        },
        icon: 'snowflake',
        args: { mode: 'cool' },
        effect: { field: 'mode', value: 'cool' },
      },
      {
        id: 'climate.auto',
        method: 'setMode',
        label: { key: 'caps:climate-control.actions.climate.auto.label', en: 'Climate auto' },
        phrase: {
          key: 'caps:climate-control.actions.climate.auto.phrase',
          en: 'Set {device} to automatic',
        },
        icon: 'thermometer',
        args: { mode: 'auto' },
        effect: { field: 'mode', value: 'auto' },
      },
      {
        id: 'climate.mode',
        method: 'setMode',
        label: { key: 'caps:climate-control.actions.climate.mode.label', en: 'Set mode' },
        phrase: {
          key: 'caps:climate-control.actions.climate.mode.phrase',
          en: 'Set {device} to {mode}',
        },
        icon: 'thermometer',
        openArgs: [
          {
            key: 'mode',
            label: {
              key: 'caps:climate-control.actions.climate.mode.openArgs.mode.label',
              en: 'Mode',
            },
            offer: {
              kind: 'enum',
              values: [
                {
                  value: 'off',
                  label: {
                    key: 'caps:climate-control.actions.climate.mode.openArgs.mode.offer.values.off.label',
                    en: 'Off',
                  },
                },
                {
                  value: 'heat',
                  label: {
                    key: 'caps:climate-control.actions.climate.mode.openArgs.mode.offer.values.heat.label',
                    en: 'Heat',
                  },
                },
                {
                  value: 'cool',
                  label: {
                    key: 'caps:climate-control.actions.climate.mode.openArgs.mode.offer.values.cool.label',
                    en: 'Cool',
                  },
                },
                {
                  value: 'auto',
                  label: {
                    key: 'caps:climate-control.actions.climate.mode.openArgs.mode.offer.values.auto.label',
                    en: 'Automatic',
                  },
                },
                {
                  value: 'heat_cool',
                  label: {
                    key: 'caps:climate-control.actions.climate.mode.openArgs.mode.offer.values.heat_cool.label',
                    en: 'Heat and cool',
                  },
                },
                {
                  value: 'fan_only',
                  label: {
                    key: 'caps:climate-control.actions.climate.mode.openArgs.mode.offer.values.fan_only.label',
                    en: 'Fan only',
                  },
                },
                {
                  value: 'dry',
                  label: {
                    key: 'caps:climate-control.actions.climate.mode.openArgs.mode.offer.values.dry.label',
                    en: 'Dry',
                  },
                },
              ],
            },
          },
        ],
        effect: { field: 'mode', fromArg: 'mode' },
      },
      {
        id: 'climate.target',
        method: 'setTarget',
        label: { key: 'caps:climate-control.actions.climate.target.label', en: 'Set temperature' },
        phrase: {
          key: 'caps:climate-control.actions.climate.target.phrase',
          en: 'Set {device} to {target}',
        },
        icon: 'thermometer',
        openArgs: [
          {
            key: 'target',
            label: {
              key: 'caps:climate-control.actions.climate.target.openArgs.target.label',
              en: 'Temperature',
            },
            offer: { kind: 'number', step: 0.5, unit: '°C' },
          },
        ],
        effect: { field: 'target', fromArg: 'target' },
      },
      {
        id: 'climate.targetRange',
        method: 'setTargetRange',
        label: {
          key: 'caps:climate-control.actions.climate.targetRange.label',
          en: 'Set temperature range',
        },
        phrase: {
          key: 'caps:climate-control.actions.climate.targetRange.phrase',
          en: 'Keep {device} between {targetLow} and {targetHigh}',
        },
        icon: 'thermometer',
        openArgs: [
          {
            key: 'targetLow',
            label: {
              key: 'caps:climate-control.actions.climate.targetRange.openArgs.targetLow.label',
              en: 'Lowest',
            },
            offer: { kind: 'number', step: 0.5, unit: '°C' },
          },
          {
            key: 'targetHigh',
            label: {
              key: 'caps:climate-control.actions.climate.targetRange.openArgs.targetHigh.label',
              en: 'Highest',
            },
            offer: { kind: 'number', step: 0.5, unit: '°C' },
          },
        ],
        effect: { field: 'targetLow', fromArg: 'targetLow' },
        sideEffects: [{ field: 'targetHigh', fromArg: 'targetHigh' }],
      },
      {
        id: 'climate.targetHumidity',
        method: 'setTargetHumidity',
        label: {
          key: 'caps:climate-control.actions.climate.targetHumidity.label',
          en: 'Set humidity',
        },
        phrase: {
          key: 'caps:climate-control.actions.climate.targetHumidity.phrase',
          en: 'Set the humidity target of {device} to {targetHumidity}',
        },
        icon: 'droplets',
        openArgs: [
          {
            key: 'targetHumidity',
            label: {
              key: 'caps:climate-control.actions.climate.targetHumidity.openArgs.targetHumidity.label',
              en: 'Humidity',
            },
            offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
          },
        ],
        effect: { field: 'targetHumidity', fromArg: 'targetHumidity' },
      },
      {
        id: 'climate.fanMode',
        method: 'setFanMode',
        label: { key: 'caps:climate-control.actions.climate.fanMode.label', en: 'Set fan mode' },
        phrase: {
          key: 'caps:climate-control.actions.climate.fanMode.phrase',
          en: 'Set the fan of {device} to {fanMode}',
        },
        icon: 'fan',
        openArgs: [
          {
            key: 'fanMode',
            label: {
              key: 'caps:climate-control.actions.climate.fanMode.openArgs.fanMode.label',
              en: 'Fan mode',
            },
            offer: { kind: 'dynamic', from: 'status', field: 'availableFanModes' },
          },
        ],
        effect: { field: 'fanMode', fromArg: 'fanMode' },
      },
      {
        id: 'climate.preset',
        method: 'setPreset',
        label: { key: 'caps:climate-control.actions.climate.preset.label', en: 'Set preset' },
        phrase: {
          key: 'caps:climate-control.actions.climate.preset.phrase',
          en: 'Set {device} to preset {preset}',
        },
        icon: 'list',
        openArgs: [
          {
            key: 'preset',
            label: {
              key: 'caps:climate-control.actions.climate.preset.openArgs.preset.label',
              en: 'Preset',
            },
            offer: { kind: 'dynamic', from: 'status', field: 'availablePresets' },
          },
        ],
        effect: { field: 'preset', fromArg: 'preset' },
      },
      {
        id: 'climate.swingVerticalOn',
        method: 'setSwingVertical',
        label: {
          key: 'caps:climate-control.actions.climate.swingVerticalOn.label',
          en: 'Vertical swing on',
        },
        phrase: {
          key: 'caps:climate-control.actions.climate.swingVerticalOn.phrase',
          en: 'Start the vertical swing of {device}',
        },
        icon: 'move-vertical',
        args: { on: true },
        effect: { field: 'swingVertical', value: true },
      },
      {
        id: 'climate.swingVerticalOff',
        method: 'setSwingVertical',
        label: {
          key: 'caps:climate-control.actions.climate.swingVerticalOff.label',
          en: 'Vertical swing off',
        },
        phrase: {
          key: 'caps:climate-control.actions.climate.swingVerticalOff.phrase',
          en: 'Stop the vertical swing of {device}',
        },
        icon: 'move-vertical',
        args: { on: false },
        effect: { field: 'swingVertical', value: false },
      },
      {
        id: 'climate.swingHorizontalOn',
        method: 'setSwingHorizontal',
        label: {
          key: 'caps:climate-control.actions.climate.swingHorizontalOn.label',
          en: 'Horizontal swing on',
        },
        phrase: {
          key: 'caps:climate-control.actions.climate.swingHorizontalOn.phrase',
          en: 'Start the horizontal swing of {device}',
        },
        icon: 'move-horizontal',
        args: { on: true },
        effect: { field: 'swingHorizontal', value: true },
      },
      {
        id: 'climate.swingHorizontalOff',
        method: 'setSwingHorizontal',
        label: {
          key: 'caps:climate-control.actions.climate.swingHorizontalOff.label',
          en: 'Horizontal swing off',
        },
        phrase: {
          key: 'caps:climate-control.actions.climate.swingHorizontalOff.phrase',
          en: 'Stop the horizontal swing of {device}',
        },
        icon: 'move-horizontal',
        args: { on: false },
        effect: { field: 'swingHorizontal', value: false },
      },
    ],
    state: [
      {
        kind: 'enum',
        field: 'mode',
        label: { key: 'caps:climate-control.state.mode.label', en: 'Mode' },
        values: [
          {
            value: 'off',
            label: { key: 'caps:climate-control.state.mode.values.off.label', en: 'Off' },
            phrase: {
              key: 'caps:climate-control.state.mode.values.off.phrase',
              en: 'When {device} turns off',
            },
          },
          {
            value: 'heat',
            label: { key: 'caps:climate-control.state.mode.values.heat.label', en: 'Heat' },
            phrase: {
              key: 'caps:climate-control.state.mode.values.heat.phrase',
              en: 'When {device} starts heating',
            },
          },
          {
            value: 'cool',
            label: { key: 'caps:climate-control.state.mode.values.cool.label', en: 'Cool' },
            phrase: {
              key: 'caps:climate-control.state.mode.values.cool.phrase',
              en: 'When {device} starts cooling',
            },
          },
          {
            value: 'auto',
            label: { key: 'caps:climate-control.state.mode.values.auto.label', en: 'Automatic' },
          },
          {
            value: 'heat_cool',
            label: {
              key: 'caps:climate-control.state.mode.values.heat_cool.label',
              en: 'Heat and cool',
            },
          },
          {
            value: 'fan_only',
            label: { key: 'caps:climate-control.state.mode.values.fan_only.label', en: 'Fan only' },
          },
          {
            value: 'dry',
            label: { key: 'caps:climate-control.state.mode.values.dry.label', en: 'Dry' },
          },
        ],
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'currentTemp',
        quantity: { key: 'caps:climate-control.state.currentTemp.quantity', en: 'the temperature' },
        label: { key: 'caps:climate-control.state.currentTemp.label', en: 'Temperature' },
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'currentHumidity',
        quantity: { key: 'caps:climate-control.state.currentHumidity.quantity', en: 'the humidity' },
        label: { key: 'caps:climate-control.state.currentHumidity.label', en: 'Humidity' },
        unit: '%',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'target',
        quantity: { key: 'caps:climate-control.state.target.quantity', en: 'the set temperature' },
        label: { key: 'caps:climate-control.state.target.label', en: 'Set temperature' },
        unit: '°C',
        icon: 'thermometer',
      },
    ],
  },
  'fan-control': {
    scope: 'device',
    noun: { key: 'caps:fan-control.noun', en: 'Fan' },
    actions: [
      {
        id: 'fan.off',
        method: 'setPercentage',
        label: { key: 'caps:fan-control.actions.fan.off.label', en: 'Fan off' },
        phrase: { key: 'caps:fan-control.actions.fan.off.phrase', en: 'Stop {device}' },
        icon: 'power-off',
        args: { speed: 0 },
        effect: { field: 'speed', value: 0 },
      },
      {
        id: 'fan.full',
        method: 'setPercentage',
        label: { key: 'caps:fan-control.actions.fan.full.label', en: 'Fan full' },
        phrase: {
          key: 'caps:fan-control.actions.fan.full.phrase',
          en: 'Run {device} at full speed',
        },
        icon: 'fan',
        args: { speed: 100 },
        effect: { field: 'speed', value: 100 },
        sideEffects: [{ field: 'preset', value: '', when: { field: 'preset', notIn: [''] } }],
      },
      {
        id: 'fan.speed',
        method: 'setPercentage',
        label: { key: 'caps:fan-control.actions.fan.speed.label', en: 'Set speed' },
        phrase: {
          key: 'caps:fan-control.actions.fan.speed.phrase',
          en: 'Set the speed of {device} to {speed}',
        },
        icon: 'fan',
        openArgs: [
          {
            key: 'speed',
            label: { key: 'caps:fan-control.actions.fan.speed.openArgs.speed.label', en: 'Speed' },
            offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
          },
        ],
        effect: { field: 'speed', fromArg: 'speed' },
        sideEffects: [{ field: 'preset', value: '', when: { field: 'preset', notIn: [''] } }],
      },
      {
        id: 'fan.preset',
        method: 'setPreset',
        label: { key: 'caps:fan-control.actions.fan.preset.label', en: 'Set preset' },
        phrase: {
          key: 'caps:fan-control.actions.fan.preset.phrase',
          en: 'Set {device} to preset {preset}',
        },
        icon: 'list',
        openArgs: [
          {
            key: 'preset',
            label: {
              key: 'caps:fan-control.actions.fan.preset.openArgs.preset.label',
              en: 'Preset',
            },
            offer: { kind: 'dynamic', from: 'status', field: 'availablePresets' },
          },
        ],
        effect: { field: 'preset', fromArg: 'preset' },
      },
      {
        id: 'fan.forward',
        method: 'setDirection',
        label: { key: 'caps:fan-control.actions.fan.forward.label', en: 'Spin forward' },
        phrase: { key: 'caps:fan-control.actions.fan.forward.phrase', en: 'Spin {device} forward' },
        icon: 'refresh-cw',
        args: { direction: 'forward' },
        effect: { field: 'direction', value: 'forward' },
      },
      {
        id: 'fan.reverse',
        method: 'setDirection',
        label: { key: 'caps:fan-control.actions.fan.reverse.label', en: 'Spin in reverse' },
        phrase: {
          key: 'caps:fan-control.actions.fan.reverse.phrase',
          en: 'Spin {device} in reverse',
        },
        icon: 'rotate-ccw',
        args: { direction: 'reverse' },
        effect: { field: 'direction', value: 'reverse' },
      },
      {
        id: 'fan.oscillateOn',
        method: 'setOscillating',
        label: { key: 'caps:fan-control.actions.fan.oscillateOn.label', en: 'Oscillate' },
        phrase: {
          key: 'caps:fan-control.actions.fan.oscillateOn.phrase',
          en: 'Make {device} oscillate',
        },
        icon: 'move-horizontal',
        args: { oscillating: true },
        effect: { field: 'oscillating', value: true },
      },
      {
        id: 'fan.oscillateOff',
        method: 'setOscillating',
        label: { key: 'caps:fan-control.actions.fan.oscillateOff.label', en: 'Stop oscillating' },
        phrase: {
          key: 'caps:fan-control.actions.fan.oscillateOff.phrase',
          en: 'Stop {device} oscillating',
        },
        icon: 'move-horizontal',
        args: { oscillating: false },
        effect: { field: 'oscillating', value: false },
      },
      {
        id: 'fan.oscillateToggle',
        method: 'toggleOscillating',
        label: {
          key: 'caps:fan-control.actions.fan.oscillateToggle.label',
          en: 'Toggle oscillation',
        },
        phrase: {
          key: 'caps:fan-control.actions.fan.oscillateToggle.phrase',
          en: 'Toggle the oscillation of {device}',
        },
        icon: 'move-horizontal',
        sideEffects: [{ field: 'oscillating', negate: true }],
      },
      {
        id: 'fan.horizontalOscillateOn',
        method: 'setOscillationAxis',
        label: {
          key: 'caps:fan-control.actions.fan.horizontalOscillateOn.label',
          en: 'Horizontal oscillation on',
        },
        phrase: {
          key: 'caps:fan-control.actions.fan.horizontalOscillateOn.phrase',
          en: 'Start the horizontal oscillation of {device}',
        },
        icon: 'move-horizontal',
        args: { axis: 'horizontal', oscillating: true },
      },
      {
        id: 'fan.horizontalOscillateOff',
        method: 'setOscillationAxis',
        label: {
          key: 'caps:fan-control.actions.fan.horizontalOscillateOff.label',
          en: 'Horizontal oscillation off',
        },
        phrase: {
          key: 'caps:fan-control.actions.fan.horizontalOscillateOff.phrase',
          en: 'Stop the horizontal oscillation of {device}',
        },
        icon: 'move-horizontal',
        args: { axis: 'horizontal', oscillating: false },
      },
      {
        id: 'fan.verticalOscillateOn',
        method: 'setOscillationAxis',
        label: {
          key: 'caps:fan-control.actions.fan.verticalOscillateOn.label',
          en: 'Vertical oscillation on',
        },
        phrase: {
          key: 'caps:fan-control.actions.fan.verticalOscillateOn.phrase',
          en: 'Start the vertical oscillation of {device}',
        },
        icon: 'move-vertical',
        args: { axis: 'vertical', oscillating: true },
      },
      {
        id: 'fan.verticalOscillateOff',
        method: 'setOscillationAxis',
        label: {
          key: 'caps:fan-control.actions.fan.verticalOscillateOff.label',
          en: 'Vertical oscillation off',
        },
        phrase: {
          key: 'caps:fan-control.actions.fan.verticalOscillateOff.phrase',
          en: 'Stop the vertical oscillation of {device}',
        },
        icon: 'move-vertical',
        args: { axis: 'vertical', oscillating: false },
      },
      {
        id: 'fan.horizontalAngle',
        method: 'setOscillationAxis',
        label: {
          key: 'caps:fan-control.actions.fan.horizontalAngle.label',
          en: 'Horizontal fixed angle',
        },
        phrase: {
          key: 'caps:fan-control.actions.fan.horizontalAngle.phrase',
          en: 'Point the horizontal angle of {device} at {angle} degrees',
        },
        icon: 'move-horizontal',
        args: { axis: 'horizontal' },
        openArgs: [
          {
            key: 'angle',
            label: {
              key: 'caps:fan-control.actions.fan.horizontalAngle.openArgs.angle.label',
              en: 'Fixed angle (degrees)',
            },
            offer: { kind: 'number', min: -90, max: 90, step: 5, unit: '°' },
          },
        ],
      },
      {
        id: 'fan.horizontalSweepFrom',
        method: 'setOscillationAxis',
        label: {
          key: 'caps:fan-control.actions.fan.horizontalSweepFrom.label',
          en: 'Horizontal sweep start',
        },
        phrase: {
          key: 'caps:fan-control.actions.fan.horizontalSweepFrom.phrase',
          en: 'Start the horizontal sweep of {device} at {sweepFrom} degrees',
        },
        icon: 'move-horizontal',
        args: { axis: 'horizontal' },
        openArgs: [
          {
            key: 'sweepFrom',
            label: {
              key: 'caps:fan-control.actions.fan.horizontalSweepFrom.openArgs.sweepFrom.label',
              en: 'Sweep start (degrees)',
            },
            offer: { kind: 'number', min: -90, max: 90, step: 5, unit: '°' },
          },
        ],
      },
      {
        id: 'fan.horizontalSweepTo',
        method: 'setOscillationAxis',
        label: {
          key: 'caps:fan-control.actions.fan.horizontalSweepTo.label',
          en: 'Horizontal sweep end',
        },
        phrase: {
          key: 'caps:fan-control.actions.fan.horizontalSweepTo.phrase',
          en: 'End the horizontal sweep of {device} at {sweepTo} degrees',
        },
        icon: 'move-horizontal',
        args: { axis: 'horizontal' },
        openArgs: [
          {
            key: 'sweepTo',
            label: {
              key: 'caps:fan-control.actions.fan.horizontalSweepTo.openArgs.sweepTo.label',
              en: 'Sweep end (degrees)',
            },
            offer: { kind: 'number', min: -90, max: 90, step: 5, unit: '°' },
          },
        ],
      },
      {
        id: 'fan.verticalAngle',
        method: 'setOscillationAxis',
        label: {
          key: 'caps:fan-control.actions.fan.verticalAngle.label',
          en: 'Vertical fixed angle',
        },
        phrase: {
          key: 'caps:fan-control.actions.fan.verticalAngle.phrase',
          en: 'Point the vertical angle of {device} at {angle} degrees',
        },
        icon: 'move-vertical',
        args: { axis: 'vertical' },
        openArgs: [
          {
            key: 'angle',
            label: {
              key: 'caps:fan-control.actions.fan.verticalAngle.openArgs.angle.label',
              en: 'Fixed angle (degrees)',
            },
            offer: { kind: 'number', min: -90, max: 90, step: 5, unit: '°' },
          },
        ],
      },
      {
        id: 'fan.verticalSweepFrom',
        method: 'setOscillationAxis',
        label: {
          key: 'caps:fan-control.actions.fan.verticalSweepFrom.label',
          en: 'Vertical sweep start',
        },
        phrase: {
          key: 'caps:fan-control.actions.fan.verticalSweepFrom.phrase',
          en: 'Start the vertical sweep of {device} at {sweepFrom} degrees',
        },
        icon: 'move-vertical',
        args: { axis: 'vertical' },
        openArgs: [
          {
            key: 'sweepFrom',
            label: {
              key: 'caps:fan-control.actions.fan.verticalSweepFrom.openArgs.sweepFrom.label',
              en: 'Sweep start (degrees)',
            },
            offer: { kind: 'number', min: -90, max: 90, step: 5, unit: '°' },
          },
        ],
      },
      {
        id: 'fan.verticalSweepTo',
        method: 'setOscillationAxis',
        label: {
          key: 'caps:fan-control.actions.fan.verticalSweepTo.label',
          en: 'Vertical sweep end',
        },
        phrase: {
          key: 'caps:fan-control.actions.fan.verticalSweepTo.phrase',
          en: 'End the vertical sweep of {device} at {sweepTo} degrees',
        },
        icon: 'move-vertical',
        args: { axis: 'vertical' },
        openArgs: [
          {
            key: 'sweepTo',
            label: {
              key: 'caps:fan-control.actions.fan.verticalSweepTo.openArgs.sweepTo.label',
              en: 'Sweep end (degrees)',
            },
            offer: { kind: 'number', min: -90, max: 90, step: 5, unit: '°' },
          },
        ],
      },
    ],
    state: [
      {
        kind: 'numeric',
        field: 'speed',
        quantity: { key: 'caps:fan-control.state.speed.quantity', en: 'the speed' },
        label: { key: 'caps:fan-control.state.speed.label', en: 'Speed' },
        unit: '%',
        icon: 'fan',
      },
      {
        kind: 'boolean',
        field: 'oscillating',
        label: { key: 'caps:fan-control.state.oscillating.label', en: 'Oscillating' },
        whenTrue: {
          key: 'caps:fan-control.state.oscillating.whenTrue',
          en: 'When {device} starts oscillating',
        },
        whenFalse: {
          key: 'caps:fan-control.state.oscillating.whenFalse',
          en: 'When {device} stops oscillating',
        },
        icon: 'move-horizontal',
      },
    ],
  },
  'humidifier': {
    scope: 'device',
    noun: { key: 'caps:humidifier.noun', en: 'Humidifier' },
    actions: [
      {
        id: 'humidifier.on',
        method: 'setOn',
        label: { key: 'caps:humidifier.actions.humidifier.on.label', en: 'Humidifier on' },
        phrase: { key: 'caps:humidifier.actions.humidifier.on.phrase', en: 'Turn on {device}' },
        icon: 'power',
        args: { on: true },
        effect: { field: 'on', value: true },
      },
      {
        id: 'humidifier.off',
        method: 'setOn',
        label: { key: 'caps:humidifier.actions.humidifier.off.label', en: 'Humidifier off' },
        phrase: { key: 'caps:humidifier.actions.humidifier.off.phrase', en: 'Turn off {device}' },
        icon: 'power-off',
        args: { on: false },
        effect: { field: 'on', value: false },
      },
      {
        id: 'humidifier.target',
        method: 'setTargetHumidity',
        label: { key: 'caps:humidifier.actions.humidifier.target.label', en: 'Set humidity' },
        phrase: {
          key: 'caps:humidifier.actions.humidifier.target.phrase',
          en: 'Set {device} to {humidity} humidity',
        },
        icon: 'droplets',
        openArgs: [
          {
            key: 'humidity',
            label: {
              key: 'caps:humidifier.actions.humidifier.target.openArgs.humidity.label',
              en: 'Humidity',
            },
            offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
          },
        ],
        effect: { field: 'targetHumidity', fromArg: 'humidity' },
      },
      {
        id: 'humidifier.mode',
        method: 'setMode',
        label: { key: 'caps:humidifier.actions.humidifier.mode.label', en: 'Set mode' },
        phrase: {
          key: 'caps:humidifier.actions.humidifier.mode.phrase',
          en: 'Set {device} to {mode}',
        },
        icon: 'list',
        openArgs: [
          {
            key: 'mode',
            label: {
              key: 'caps:humidifier.actions.humidifier.mode.openArgs.mode.label',
              en: 'Mode',
            },
            offer: { kind: 'dynamic', from: 'status', field: 'availableModes' },
          },
        ],
        effect: { field: 'mode', fromArg: 'mode' },
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'on',
        label: { key: 'caps:humidifier.state.on.label', en: 'On' },
        whenTrue: { key: 'caps:humidifier.state.on.whenTrue', en: 'When {device} turns on' },
        whenFalse: { key: 'caps:humidifier.state.on.whenFalse', en: 'When {device} turns off' },
        icon: 'power',
      },
      {
        kind: 'numeric',
        field: 'currentHumidity',
        quantity: { key: 'caps:humidifier.state.currentHumidity.quantity', en: 'the humidity' },
        label: { key: 'caps:humidifier.state.currentHumidity.label', en: 'Humidity' },
        unit: '%',
        icon: 'droplets',
      },
    ],
  },
  'water-heater': {
    scope: 'device',
    noun: { key: 'caps:water-heater.noun', en: 'Water heater' },
    actions: [
      {
        id: 'waterHeater.off',
        method: 'setOperationMode',
        label: { key: 'caps:water-heater.actions.waterHeater.off.label', en: 'Water heater off' },
        phrase: { key: 'caps:water-heater.actions.waterHeater.off.phrase', en: 'Turn off {device}' },
        icon: 'power-off',
        args: { mode: 'off' },
        effect: { field: 'operationMode', value: 'off' },
      },
      {
        id: 'waterHeater.mode',
        method: 'setOperationMode',
        label: { key: 'caps:water-heater.actions.waterHeater.mode.label', en: 'Set mode' },
        phrase: {
          key: 'caps:water-heater.actions.waterHeater.mode.phrase',
          en: 'Set {device} to {mode}',
        },
        icon: 'list',
        openArgs: [
          {
            key: 'mode',
            label: {
              key: 'caps:water-heater.actions.waterHeater.mode.openArgs.mode.label',
              en: 'Mode',
            },
            offer: { kind: 'dynamic', from: 'status', field: 'availableModes' },
          },
        ],
        effect: { field: 'operationMode', fromArg: 'mode' },
      },
      {
        id: 'waterHeater.awayOn',
        method: 'setAway',
        label: {
          key: 'caps:water-heater.actions.waterHeater.awayOn.label',
          en: 'Water heater away on',
        },
        phrase: {
          key: 'caps:water-heater.actions.waterHeater.awayOn.phrase',
          en: 'Put {device} in away mode',
        },
        icon: 'plane',
        args: { on: true },
        effect: { field: 'away', value: true },
      },
      {
        id: 'waterHeater.awayOff',
        method: 'setAway',
        label: {
          key: 'caps:water-heater.actions.waterHeater.awayOff.label',
          en: 'Water heater away off',
        },
        phrase: {
          key: 'caps:water-heater.actions.waterHeater.awayOff.phrase',
          en: 'Take {device} out of away mode',
        },
        icon: 'house',
        args: { on: false },
        effect: { field: 'away', value: false },
      },
      {
        id: 'waterHeater.target',
        method: 'setTargetTemp',
        label: { key: 'caps:water-heater.actions.waterHeater.target.label', en: 'Set temperature' },
        phrase: {
          key: 'caps:water-heater.actions.waterHeater.target.phrase',
          en: 'Heat the water of {device} to {temp}',
        },
        icon: 'thermometer',
        openArgs: [
          {
            key: 'temp',
            label: {
              key: 'caps:water-heater.actions.waterHeater.target.openArgs.temp.label',
              en: 'Temperature',
            },
            offer: { kind: 'number', step: 1, unit: '°C' },
          },
        ],
        effect: { field: 'targetTemp', fromArg: 'temp' },
      },
    ],
    state: [
      {
        kind: 'numeric',
        field: 'currentTemp',
        quantity: {
          key: 'caps:water-heater.state.currentTemp.quantity',
          en: 'the water temperature',
        },
        label: { key: 'caps:water-heater.state.currentTemp.label', en: 'Water temperature' },
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'boolean',
        field: 'away',
        label: { key: 'caps:water-heater.state.away.label', en: 'Away mode' },
        whenTrue: {
          key: 'caps:water-heater.state.away.whenTrue',
          en: 'When {device} goes into away mode',
        },
        whenFalse: {
          key: 'caps:water-heater.state.away.whenFalse',
          en: 'When {device} leaves away mode',
        },
        icon: 'plane',
      },
      {
        kind: 'value',
        field: 'operationMode',
        label: { key: 'caps:water-heater.state.operationMode.label', en: 'Mode' },
        offer: { kind: 'dynamic', from: 'status', field: 'availableModes' },
        icon: 'list',
      },
    ],
  },
  'heating-valve': {
    scope: 'device',
    noun: { key: 'caps:heating-valve.noun', en: 'Radiator valve' },
    state: [
      {
        kind: 'numeric',
        field: 'position',
        quantity: { key: 'caps:heating-valve.state.position.quantity', en: 'the valve opening' },
        label: { key: 'caps:heating-valve.state.position.label', en: 'Valve opening' },
        unit: '%',
        icon: 'heater',
      },
    ],
  },
  'alarm-panel': {
    scope: 'device',
    noun: { key: 'caps:alarm-panel.noun', en: 'Alarm panel' },
    actions: [
      {
        id: 'alarm.trigger',
        method: 'trigger',
        label: { key: 'caps:alarm-panel.actions.alarm.trigger.label', en: 'Trigger alarm' },
        phrase: {
          key: 'caps:alarm-panel.actions.alarm.trigger.phrase',
          en: 'Trigger the alarm on {device}',
        },
        icon: 'siren',
      },
      {
        id: 'alarm.disarm',
        method: 'disarm',
        label: { key: 'caps:alarm-panel.actions.alarm.disarm.label', en: 'Disarm' },
        phrase: { key: 'caps:alarm-panel.actions.alarm.disarm.phrase', en: 'Disarm {device}' },
        icon: 'shield-off',
        openArgs: [
          {
            key: 'code',
            label: {
              key: 'caps:alarm-panel.actions.alarm.disarm.openArgs.code.label',
              en: 'PIN code',
            },
            offer: { kind: 'text', secret: true },
            optional: true,
          },
        ],
        effect: { field: 'state', value: 'disarmed' },
        hold: {
          effects: [
            { field: 'state', value: 'disarming', when: { field: 'state', notIn: ['disarmed'] } },
          ],
        },
      },
      {
        id: 'alarm.arm.home',
        method: 'arm',
        label: { key: 'caps:alarm-panel.actions.alarm.arm.home.label', en: 'Arm home' },
        phrase: {
          key: 'caps:alarm-panel.actions.alarm.arm.home.phrase',
          en: 'Arm {device} for home',
        },
        icon: 'house',
        args: { mode: 'home' },
        openArgs: [
          {
            key: 'code',
            label: {
              key: 'caps:alarm-panel.actions.alarm.arm.home.openArgs.code.label',
              en: 'PIN code',
            },
            offer: { kind: 'text', secret: true },
            optional: true,
          },
        ],
        effect: { field: 'state', value: 'armed_home' },
        hold: {
          effects: [
            { field: 'state', value: 'arming', when: { field: 'state', notIn: ['armed_home'] } },
          ],
        },
      },
      {
        id: 'alarm.arm.away',
        method: 'arm',
        label: { key: 'caps:alarm-panel.actions.alarm.arm.away.label', en: 'Arm away' },
        phrase: {
          key: 'caps:alarm-panel.actions.alarm.arm.away.phrase',
          en: 'Arm {device} for away',
        },
        icon: 'shield-check',
        args: { mode: 'away' },
        openArgs: [
          {
            key: 'code',
            label: {
              key: 'caps:alarm-panel.actions.alarm.arm.away.openArgs.code.label',
              en: 'PIN code',
            },
            offer: { kind: 'text', secret: true },
            optional: true,
          },
        ],
        effect: { field: 'state', value: 'armed_away' },
        hold: {
          effects: [
            { field: 'state', value: 'arming', when: { field: 'state', notIn: ['armed_away'] } },
          ],
        },
      },
      {
        id: 'alarm.arm.night',
        method: 'arm',
        label: { key: 'caps:alarm-panel.actions.alarm.arm.night.label', en: 'Arm night' },
        phrase: {
          key: 'caps:alarm-panel.actions.alarm.arm.night.phrase',
          en: 'Arm {device} for the night',
        },
        icon: 'moon',
        args: { mode: 'night' },
        openArgs: [
          {
            key: 'code',
            label: {
              key: 'caps:alarm-panel.actions.alarm.arm.night.openArgs.code.label',
              en: 'PIN code',
            },
            offer: { kind: 'text', secret: true },
            optional: true,
          },
        ],
        effect: { field: 'state', value: 'armed_night' },
        hold: {
          effects: [
            { field: 'state', value: 'arming', when: { field: 'state', notIn: ['armed_night'] } },
          ],
        },
      },
      {
        id: 'alarm.arm.vacation',
        method: 'arm',
        label: { key: 'caps:alarm-panel.actions.alarm.arm.vacation.label', en: 'Arm vacation' },
        phrase: {
          key: 'caps:alarm-panel.actions.alarm.arm.vacation.phrase',
          en: 'Arm {device} for vacation',
        },
        icon: 'plane',
        args: { mode: 'vacation' },
        openArgs: [
          {
            key: 'code',
            label: {
              key: 'caps:alarm-panel.actions.alarm.arm.vacation.openArgs.code.label',
              en: 'PIN code',
            },
            offer: { kind: 'text', secret: true },
            optional: true,
          },
        ],
        effect: { field: 'state', value: 'armed_vacation' },
        hold: {
          effects: [
            { field: 'state', value: 'arming', when: { field: 'state', notIn: ['armed_vacation'] } },
          ],
        },
      },
      {
        id: 'alarm.arm.custom_bypass',
        method: 'arm',
        label: {
          key: 'caps:alarm-panel.actions.alarm.arm.custom_bypass.label',
          en: 'Arm custom bypass',
        },
        phrase: {
          key: 'caps:alarm-panel.actions.alarm.arm.custom_bypass.phrase',
          en: 'Arm {device} with its custom bypass',
        },
        icon: 'shield-half',
        args: { mode: 'custom_bypass' },
        openArgs: [
          {
            key: 'code',
            label: {
              key: 'caps:alarm-panel.actions.alarm.arm.custom_bypass.openArgs.code.label',
              en: 'PIN code',
            },
            offer: { kind: 'text', secret: true },
            optional: true,
          },
        ],
        effect: { field: 'state', value: 'armed_custom_bypass' },
        hold: {
          effects: [
            {
              field: 'state',
              value: 'arming',
              when: { field: 'state', notIn: ['armed_custom_bypass'] },
            },
          ],
        },
      },
    ],
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: { key: 'caps:alarm-panel.state.state.label', en: 'Alarm state' },
        values: [
          {
            value: 'disarmed',
            label: { key: 'caps:alarm-panel.state.state.values.disarmed.label', en: 'Disarmed' },
            phrase: {
              key: 'caps:alarm-panel.state.state.values.disarmed.phrase',
              en: 'When {device} is disarmed',
            },
          },
          {
            value: 'armed_home',
            label: { key: 'caps:alarm-panel.state.state.values.armed_home.label', en: 'Armed home' },
            phrase: {
              key: 'caps:alarm-panel.state.state.values.armed_home.phrase',
              en: 'When {device} is armed for home',
            },
          },
          {
            value: 'armed_away',
            label: { key: 'caps:alarm-panel.state.state.values.armed_away.label', en: 'Armed away' },
            phrase: {
              key: 'caps:alarm-panel.state.state.values.armed_away.phrase',
              en: 'When {device} is armed for away',
            },
          },
          {
            value: 'armed_night',
            label: {
              key: 'caps:alarm-panel.state.state.values.armed_night.label',
              en: 'Armed night',
            },
            phrase: {
              key: 'caps:alarm-panel.state.state.values.armed_night.phrase',
              en: 'When {device} is armed for the night',
            },
          },
          {
            value: 'armed_vacation',
            label: {
              key: 'caps:alarm-panel.state.state.values.armed_vacation.label',
              en: 'Armed vacation',
            },
          },
          {
            value: 'armed_custom_bypass',
            label: {
              key: 'caps:alarm-panel.state.state.values.armed_custom_bypass.label',
              en: 'Armed with bypass',
            },
          },
          {
            value: 'arming',
            label: { key: 'caps:alarm-panel.state.state.values.arming.label', en: 'Arming' },
          },
          {
            value: 'disarming',
            label: { key: 'caps:alarm-panel.state.state.values.disarming.label', en: 'Disarming' },
          },
          {
            value: 'pending',
            label: { key: 'caps:alarm-panel.state.state.values.pending.label', en: 'Entry delay' },
          },
          {
            value: 'triggered',
            label: { key: 'caps:alarm-panel.state.state.values.triggered.label', en: 'Triggered' },
            phrase: {
              key: 'caps:alarm-panel.state.state.values.triggered.phrase',
              en: 'When {device} goes off',
            },
          },
        ],
        icon: 'shield',
      },
    ],
  },
  'button': {
    scope: 'device',
    noun: { key: 'caps:button.noun', en: 'Button' },
    actions: [
      {
        id: 'button.press',
        method: 'press',
        label: { key: 'caps:button.actions.button.press.label', en: 'Press' },
        phrase: { key: 'caps:button.actions.button.press.phrase', en: 'Press {device}' },
        icon: 'circle-dot',
      },
    ],
  },
  'ir-transmitter': {
    scope: 'device',
    noun: { key: 'caps:ir-transmitter.noun', en: 'IR / RF transmitter' },
    notOperatorFacing: {
      send: 'a raw pulse train is not something an operator composes in an automation; the remote that owns the command table sends it',
      learn: 'an interactive capture the operator starts from the source dialog and answers by pressing a physical remote; no automation can supply the signal',
    },
  },
  'control': {
    scope: 'device',
    noun: { key: 'caps:control.noun', en: 'Control' },
    actions: [
      {
        id: 'select.next',
        method: 'next',
        label: { key: 'caps:control.actions.select.next.label', en: 'Next option' },
        phrase: {
          key: 'caps:control.actions.select.next.phrase',
          en: 'Select the next option on {device}',
        },
        icon: 'skip-forward',
        openArgs: [
          {
            key: 'cycle',
            label: {
              key: 'caps:control.actions.select.next.openArgs.cycle.label',
              en: 'Wrap to the first option',
            },
            offer: { kind: 'boolean' },
          },
        ],
      },
      {
        id: 'select.previous',
        method: 'previous',
        label: { key: 'caps:control.actions.select.previous.label', en: 'Previous option' },
        phrase: {
          key: 'caps:control.actions.select.previous.phrase',
          en: 'Select the previous option on {device}',
        },
        icon: 'skip-back',
        openArgs: [
          {
            key: 'cycle',
            label: {
              key: 'caps:control.actions.select.previous.openArgs.cycle.label',
              en: 'Wrap to the last option',
            },
            offer: { kind: 'boolean' },
          },
        ],
      },
      {
        id: 'select.first',
        method: 'first',
        label: { key: 'caps:control.actions.select.first.label', en: 'First option' },
        phrase: {
          key: 'caps:control.actions.select.first.phrase',
          en: 'Select the first option on {device}',
        },
        icon: 'chevron-first',
      },
      {
        id: 'select.last',
        method: 'last',
        label: { key: 'caps:control.actions.select.last.label', en: 'Last option' },
        phrase: {
          key: 'caps:control.actions.select.last.phrase',
          en: 'Select the last option on {device}',
        },
        icon: 'chevron-last',
      },
    ],
    notOperatorFacing: {
      setValue: 'the value shape depends on the control kind (numeric / select / text / datetime) read from status; a typed picker for it is a follow-up of the automations rework',
    },
    state: [
      {
        kind: 'value',
        field: 'value',
        label: { key: 'caps:control.state.value.label', en: 'Value' },
        offer: { kind: 'dynamic', from: 'status', field: 'options' },
        icon: 'sliders-horizontal',
      },
    ],
  },
  'motion-trigger': {
    scope: 'device',
    noun: { key: 'caps:motion-trigger.noun', en: 'Motion trigger' },
    actions: [
      {
        id: 'motionTrigger.on',
        method: 'setMotionTrigger',
        label: {
          key: 'caps:motion-trigger.actions.motionTrigger.on.label',
          en: 'Motion trigger on',
        },
        phrase: {
          key: 'caps:motion-trigger.actions.motionTrigger.on.phrase',
          en: 'Let motion trigger {device}',
        },
        icon: 'activity',
        args: { enabled: true },
        effect: { field: 'enabled', value: true },
      },
      {
        id: 'motionTrigger.off',
        method: 'setMotionTrigger',
        label: {
          key: 'caps:motion-trigger.actions.motionTrigger.off.label',
          en: 'Motion trigger off',
        },
        phrase: {
          key: 'caps:motion-trigger.actions.motionTrigger.off.phrase',
          en: 'Stop motion triggering {device}',
        },
        icon: 'activity',
        args: { enabled: false },
        effect: { field: 'enabled', value: false },
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'enabled',
        label: { key: 'caps:motion-trigger.state.enabled.label', en: 'Motion trigger' },
        whenTrue: {
          key: 'caps:motion-trigger.state.enabled.whenTrue',
          en: 'When motion triggering is turned on for {device}',
        },
        whenFalse: {
          key: 'caps:motion-trigger.state.enabled.whenFalse',
          en: 'When motion triggering is turned off for {device}',
        },
        icon: 'activity',
      },
    ],
    events: {
      onMotionTriggerChanged: {
        notOperatorFacing: 'the `enabled` state trigger phrases both edges of this change',
      },
    },
  },
  'siren': {
    scope: 'device',
    noun: { key: 'caps:siren.noun', en: 'Siren' },
    actions: [
      {
        id: 'siren.trigger',
        method: 'trigger',
        label: { key: 'caps:siren.actions.siren.trigger.label', en: 'Sound the siren' },
        phrase: { key: 'caps:siren.actions.siren.trigger.phrase', en: 'Sound {device}' },
        icon: 'siren',
        args: {  },
      },
      {
        id: 'siren.triggerPlays',
        method: 'trigger',
        label: { key: 'caps:siren.actions.siren.triggerPlays.label', en: 'Sound the siren N times' },
        phrase: {
          key: 'caps:siren.actions.siren.triggerPlays.phrase',
          en: 'Sound {device} {plays} times',
        },
        icon: 'siren',
        openArgs: [
          {
            key: 'plays',
            label: {
              key: 'caps:siren.actions.siren.triggerPlays.openArgs.plays.label',
              en: 'Plays',
            },
            offer: {
              kind: 'dynamic',
              from: 'method',
              method: 'getPlayChoices',
              valueKind: 'number',
            },
          },
        ],
      },
      {
        id: 'siren.stop',
        method: 'stop',
        label: { key: 'caps:siren.actions.siren.stop.label', en: 'Silence the siren' },
        phrase: { key: 'caps:siren.actions.siren.stop.phrase', en: 'Silence {device}' },
        icon: 'siren',
        args: {  },
        effect: { field: 'active', value: false },
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'active',
        label: { key: 'caps:siren.state.active.label', en: 'Siren sounding' },
        whenTrue: { key: 'caps:siren.state.active.whenTrue', en: 'When {device} starts sounding' },
        whenFalse: { key: 'caps:siren.state.active.whenFalse', en: 'When {device} falls silent' },
        icon: 'siren',
      },
    ],
    events: {
      onSirenChanged: {
        notOperatorFacing: 'the `active` state trigger phrases both edges of this change',
      },
    },
  },
  'vacuum-control': {
    scope: 'device',
    noun: { key: 'caps:vacuum-control.noun', en: 'Robot vacuum' },
    actions: [
      {
        id: 'vacuum.start',
        method: 'start',
        label: { key: 'caps:vacuum-control.actions.vacuum.start.label', en: 'Start cleaning' },
        phrase: {
          key: 'caps:vacuum-control.actions.vacuum.start.phrase',
          en: 'Start {device} cleaning',
        },
        icon: 'play',
      },
      {
        id: 'vacuum.pause',
        method: 'pause',
        label: { key: 'caps:vacuum-control.actions.vacuum.pause.label', en: 'Pause' },
        phrase: { key: 'caps:vacuum-control.actions.vacuum.pause.phrase', en: 'Pause {device}' },
        icon: 'pause',
      },
      {
        id: 'vacuum.stop',
        method: 'stop',
        label: { key: 'caps:vacuum-control.actions.vacuum.stop.label', en: 'Stop' },
        phrase: { key: 'caps:vacuum-control.actions.vacuum.stop.phrase', en: 'Stop {device}' },
        icon: 'square',
      },
      {
        id: 'vacuum.dock',
        method: 'returnToBase',
        label: { key: 'caps:vacuum-control.actions.vacuum.dock.label', en: 'Return to base' },
        phrase: {
          key: 'caps:vacuum-control.actions.vacuum.dock.phrase',
          en: 'Send {device} back to its base',
        },
        icon: 'house',
      },
      {
        id: 'vacuum.locate',
        method: 'locate',
        label: { key: 'caps:vacuum-control.actions.vacuum.locate.label', en: 'Locate' },
        phrase: {
          key: 'caps:vacuum-control.actions.vacuum.locate.phrase',
          en: 'Make {device} beep so you can find it',
        },
        icon: 'map-pin',
      },
      {
        id: 'vacuum.fanSpeed',
        method: 'setFanSpeed',
        label: { key: 'caps:vacuum-control.actions.vacuum.fanSpeed.label', en: 'Set suction' },
        phrase: {
          key: 'caps:vacuum-control.actions.vacuum.fanSpeed.phrase',
          en: 'Set the suction of {device} to {speed}',
        },
        icon: 'fan',
        openArgs: [
          {
            key: 'speed',
            label: {
              key: 'caps:vacuum-control.actions.vacuum.fanSpeed.openArgs.speed.label',
              en: 'Suction',
            },
            offer: { kind: 'dynamic', from: 'status', field: 'availableFanSpeeds' },
          },
        ],
      },
    ],
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: { key: 'caps:vacuum-control.state.state.label', en: 'Activity' },
        values: [
          {
            value: 'idle',
            label: { key: 'caps:vacuum-control.state.state.values.idle.label', en: 'Idle' },
          },
          {
            value: 'cleaning',
            label: { key: 'caps:vacuum-control.state.state.values.cleaning.label', en: 'Cleaning' },
            phrase: {
              key: 'caps:vacuum-control.state.state.values.cleaning.phrase',
              en: 'When {device} starts cleaning',
            },
          },
          {
            value: 'paused',
            label: { key: 'caps:vacuum-control.state.state.values.paused.label', en: 'Paused' },
          },
          {
            value: 'returning',
            label: {
              key: 'caps:vacuum-control.state.state.values.returning.label',
              en: 'Returning',
            },
            phrase: {
              key: 'caps:vacuum-control.state.state.values.returning.phrase',
              en: 'When {device} heads back to its base',
            },
          },
          {
            value: 'docked',
            label: { key: 'caps:vacuum-control.state.state.values.docked.label', en: 'Docked' },
            phrase: {
              key: 'caps:vacuum-control.state.state.values.docked.phrase',
              en: 'When {device} docks',
            },
          },
          {
            value: 'drying',
            label: { key: 'caps:vacuum-control.state.state.values.drying.label', en: 'Drying' },
          },
          {
            value: 'error',
            label: { key: 'caps:vacuum-control.state.state.values.error.label', en: 'Error' },
            phrase: {
              key: 'caps:vacuum-control.state.state.values.error.phrase',
              en: 'When {device} reports an error',
            },
          },
        ],
        icon: 'bot',
      },
      {
        kind: 'numeric',
        field: 'batteryLevel',
        quantity: {
          key: 'caps:vacuum-control.state.batteryLevel.quantity',
          en: 'the battery level',
        },
        label: { key: 'caps:vacuum-control.state.batteryLevel.label', en: 'Battery' },
        unit: '%',
        icon: 'battery',
      },
    ],
  },
  'lawn-mower-control': {
    scope: 'device',
    noun: { key: 'caps:lawn-mower-control.noun', en: 'Robot mower' },
    actions: [
      {
        id: 'lawnMower.start',
        method: 'startMowing',
        label: { key: 'caps:lawn-mower-control.actions.lawnMower.start.label', en: 'Start mowing' },
        phrase: {
          key: 'caps:lawn-mower-control.actions.lawnMower.start.phrase',
          en: 'Start {device} mowing',
        },
        icon: 'play',
      },
      {
        id: 'lawnMower.pause',
        method: 'pause',
        label: { key: 'caps:lawn-mower-control.actions.lawnMower.pause.label', en: 'Pause mower' },
        phrase: {
          key: 'caps:lawn-mower-control.actions.lawnMower.pause.phrase',
          en: 'Pause {device}',
        },
        icon: 'pause',
      },
      {
        id: 'lawnMower.dock',
        method: 'dock',
        label: { key: 'caps:lawn-mower-control.actions.lawnMower.dock.label', en: 'Dock mower' },
        phrase: {
          key: 'caps:lawn-mower-control.actions.lawnMower.dock.phrase',
          en: 'Send {device} back to its dock',
        },
        icon: 'house',
      },
    ],
    state: [
      {
        kind: 'enum',
        field: 'activity',
        label: { key: 'caps:lawn-mower-control.state.activity.label', en: 'Activity' },
        values: [
          {
            value: 'idle',
            label: { key: 'caps:lawn-mower-control.state.activity.values.idle.label', en: 'Idle' },
          },
          {
            value: 'mowing',
            label: {
              key: 'caps:lawn-mower-control.state.activity.values.mowing.label',
              en: 'Mowing',
            },
            phrase: {
              key: 'caps:lawn-mower-control.state.activity.values.mowing.phrase',
              en: 'When {device} starts mowing',
            },
          },
          {
            value: 'paused',
            label: {
              key: 'caps:lawn-mower-control.state.activity.values.paused.label',
              en: 'Paused',
            },
          },
          {
            value: 'docked',
            label: {
              key: 'caps:lawn-mower-control.state.activity.values.docked.label',
              en: 'Docked',
            },
            phrase: {
              key: 'caps:lawn-mower-control.state.activity.values.docked.phrase',
              en: 'When {device} docks',
            },
          },
          {
            value: 'error',
            label: { key: 'caps:lawn-mower-control.state.activity.values.error.label', en: 'Error' },
            phrase: {
              key: 'caps:lawn-mower-control.state.activity.values.error.phrase',
              en: 'When {device} reports an error',
            },
          },
        ],
        icon: 'bot',
      },
      {
        kind: 'numeric',
        field: 'batteryLevel',
        quantity: {
          key: 'caps:lawn-mower-control.state.batteryLevel.quantity',
          en: 'the battery level',
        },
        label: { key: 'caps:lawn-mower-control.state.batteryLevel.label', en: 'Battery' },
        unit: '%',
        icon: 'battery',
      },
    ],
  },
  'dishwasher': {
    scope: 'device',
    noun: { key: 'caps:dishwasher.noun', en: 'Dishwasher' },
    actions: [
      {
        id: 'dishwasher.start',
        method: 'start',
        label: { key: 'caps:dishwasher.actions.dishwasher.start.label', en: 'Start cycle' },
        phrase: { key: 'caps:dishwasher.actions.dishwasher.start.phrase', en: 'Start {device}' },
        icon: 'play',
        openArgs: [
          {
            key: 'program',
            label: {
              key: 'caps:dishwasher.actions.dishwasher.start.openArgs.program.label',
              en: 'Programme',
            },
            offer: { kind: 'dynamic', from: 'status', field: 'availablePrograms' },
            optional: true,
          },
        ],
      },
      {
        id: 'dishwasher.pause',
        method: 'pause',
        label: { key: 'caps:dishwasher.actions.dishwasher.pause.label', en: 'Pause' },
        phrase: { key: 'caps:dishwasher.actions.dishwasher.pause.phrase', en: 'Pause {device}' },
        icon: 'pause',
      },
      {
        id: 'dishwasher.resume',
        method: 'resume',
        label: { key: 'caps:dishwasher.actions.dishwasher.resume.label', en: 'Resume' },
        phrase: { key: 'caps:dishwasher.actions.dishwasher.resume.phrase', en: 'Resume {device}' },
        icon: 'play',
      },
      {
        id: 'dishwasher.stop',
        method: 'stop',
        label: { key: 'caps:dishwasher.actions.dishwasher.stop.label', en: 'Stop' },
        phrase: { key: 'caps:dishwasher.actions.dishwasher.stop.phrase', en: 'Stop {device}' },
        icon: 'square',
      },
      {
        id: 'dishwasher.program',
        method: 'setProgram',
        label: { key: 'caps:dishwasher.actions.dishwasher.program.label', en: 'Choose programme' },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.program.phrase',
          en: 'Select the {program} programme on {device}',
        },
        icon: 'list',
        openArgs: [
          {
            key: 'program',
            label: {
              key: 'caps:dishwasher.actions.dishwasher.program.openArgs.program.label',
              en: 'Programme',
            },
            offer: { kind: 'dynamic', from: 'status', field: 'availablePrograms' },
          },
        ],
      },
      {
        id: 'dishwasher.powerOn',
        method: 'setPower',
        label: { key: 'caps:dishwasher.actions.dishwasher.powerOn.label', en: 'Power on' },
        phrase: { key: 'caps:dishwasher.actions.dishwasher.powerOn.phrase', en: 'Turn on {device}' },
        icon: 'power',
        args: { on: true },
      },
      {
        id: 'dishwasher.powerOff',
        method: 'setPower',
        label: { key: 'caps:dishwasher.actions.dishwasher.powerOff.label', en: 'Power off' },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.powerOff.phrase',
          en: 'Turn off {device}',
        },
        icon: 'power-off',
        args: { on: false },
      },
      {
        id: 'dishwasher.halfLoadOn',
        method: 'setHalfLoad',
        label: { key: 'caps:dishwasher.actions.dishwasher.halfLoadOn.label', en: 'Half load on' },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.halfLoadOn.phrase',
          en: 'Turn on half load on {device}',
        },
        icon: 'contrast',
        args: { on: true },
      },
      {
        id: 'dishwasher.halfLoadOff',
        method: 'setHalfLoad',
        label: { key: 'caps:dishwasher.actions.dishwasher.halfLoadOff.label', en: 'Half load off' },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.halfLoadOff.phrase',
          en: 'Turn off half load on {device}',
        },
        icon: 'contrast',
        args: { on: false },
      },
      {
        id: 'dishwasher.hygienePlusOn',
        method: 'setHygienePlus',
        label: {
          key: 'caps:dishwasher.actions.dishwasher.hygienePlusOn.label',
          en: 'Hygiene Plus on',
        },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.hygienePlusOn.phrase',
          en: 'Turn on Hygiene Plus on {device}',
        },
        icon: 'sparkles',
        args: { on: true },
      },
      {
        id: 'dishwasher.hygienePlusOff',
        method: 'setHygienePlus',
        label: {
          key: 'caps:dishwasher.actions.dishwasher.hygienePlusOff.label',
          en: 'Hygiene Plus off',
        },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.hygienePlusOff.phrase',
          en: 'Turn off Hygiene Plus on {device}',
        },
        icon: 'sparkles',
        args: { on: false },
      },
      {
        id: 'dishwasher.extraDryOn',
        method: 'setExtraDry',
        label: { key: 'caps:dishwasher.actions.dishwasher.extraDryOn.label', en: 'Extra dry on' },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.extraDryOn.phrase',
          en: 'Turn on extra dry on {device}',
        },
        icon: 'sun',
        args: { on: true },
      },
      {
        id: 'dishwasher.extraDryOff',
        method: 'setExtraDry',
        label: { key: 'caps:dishwasher.actions.dishwasher.extraDryOff.label', en: 'Extra dry off' },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.extraDryOff.phrase',
          en: 'Turn off extra dry on {device}',
        },
        icon: 'sun',
        args: { on: false },
      },
      {
        id: 'dishwasher.intensiveZoneOn',
        method: 'setIntensiveZone',
        label: {
          key: 'caps:dishwasher.actions.dishwasher.intensiveZoneOn.label',
          en: 'Intensive zone on',
        },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.intensiveZoneOn.phrase',
          en: 'Turn on the intensive zone on {device}',
        },
        icon: 'flame',
        args: { on: true },
      },
      {
        id: 'dishwasher.intensiveZoneOff',
        method: 'setIntensiveZone',
        label: {
          key: 'caps:dishwasher.actions.dishwasher.intensiveZoneOff.label',
          en: 'Intensive zone off',
        },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.intensiveZoneOff.phrase',
          en: 'Turn off the intensive zone on {device}',
        },
        icon: 'flame',
        args: { on: false },
      },
      {
        id: 'dishwasher.varioSpeedOn',
        method: 'setVarioSpeedPlus',
        label: {
          key: 'caps:dishwasher.actions.dishwasher.varioSpeedOn.label',
          en: 'Speed boost on',
        },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.varioSpeedOn.phrase',
          en: 'Turn on the speed boost on {device}',
        },
        icon: 'zap',
        args: { on: true },
      },
      {
        id: 'dishwasher.varioSpeedOff',
        method: 'setVarioSpeedPlus',
        label: {
          key: 'caps:dishwasher.actions.dishwasher.varioSpeedOff.label',
          en: 'Speed boost off',
        },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.varioSpeedOff.phrase',
          en: 'Turn off the speed boost on {device}',
        },
        icon: 'zap',
        args: { on: false },
      },
      {
        id: 'dishwasher.childLockOn',
        method: 'setChildLock',
        label: { key: 'caps:dishwasher.actions.dishwasher.childLockOn.label', en: 'Child lock on' },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.childLockOn.phrase',
          en: 'Turn on the child lock of {device}',
        },
        icon: 'lock',
        args: { on: true },
      },
      {
        id: 'dishwasher.childLockOff',
        method: 'setChildLock',
        label: {
          key: 'caps:dishwasher.actions.dishwasher.childLockOff.label',
          en: 'Child lock off',
        },
        phrase: {
          key: 'caps:dishwasher.actions.dishwasher.childLockOff.phrase',
          en: 'Turn off the child lock of {device}',
        },
        icon: 'lock-open',
        args: { on: false },
      },
    ],
    notOperatorFacing: {
      setOption: 'a raw appliance option key/value; every option worth naming has its own action above',
    },
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: { key: 'caps:dishwasher.state.state.label', en: 'Cycle' },
        values: [
          {
            value: 'idle',
            label: { key: 'caps:dishwasher.state.state.values.idle.label', en: 'Idle' },
          },
          {
            value: 'running',
            label: { key: 'caps:dishwasher.state.state.values.running.label', en: 'Running' },
            phrase: {
              key: 'caps:dishwasher.state.state.values.running.phrase',
              en: 'When {device} starts a cycle',
            },
          },
          {
            value: 'paused',
            label: { key: 'caps:dishwasher.state.state.values.paused.label', en: 'Paused' },
          },
          {
            value: 'finished',
            label: { key: 'caps:dishwasher.state.state.values.finished.label', en: 'Finished' },
            phrase: {
              key: 'caps:dishwasher.state.state.values.finished.phrase',
              en: 'When {device} finishes',
            },
          },
          {
            value: 'error',
            label: { key: 'caps:dishwasher.state.state.values.error.label', en: 'Error' },
            phrase: {
              key: 'caps:dishwasher.state.state.values.error.phrase',
              en: 'When {device} reports an error',
            },
          },
          {
            value: 'unavailable',
            label: {
              key: 'caps:dishwasher.state.state.values.unavailable.label',
              en: 'Unavailable',
            },
          },
        ],
        icon: 'washing-machine',
      },
      {
        kind: 'numeric',
        field: 'progress',
        quantity: { key: 'caps:dishwasher.state.progress.quantity', en: 'the cycle progress' },
        label: { key: 'caps:dishwasher.state.progress.label', en: 'Progress' },
        unit: '%',
        icon: 'loader',
      },
      {
        kind: 'boolean',
        field: 'doorOpen',
        label: { key: 'caps:dishwasher.state.doorOpen.label', en: 'Door open' },
        whenTrue: {
          key: 'caps:dishwasher.state.doorOpen.whenTrue',
          en: 'When the door of {device} opens',
        },
        whenFalse: {
          key: 'caps:dishwasher.state.doorOpen.whenFalse',
          en: 'When the door of {device} closes',
        },
        icon: 'door-open',
      },
      {
        kind: 'boolean',
        field: 'filterCleaningDue',
        label: { key: 'caps:dishwasher.state.filterCleaningDue.label', en: 'Filter cleaning due' },
        whenTrue: {
          key: 'caps:dishwasher.state.filterCleaningDue.whenTrue',
          en: 'When {device} asks for its filter to be cleaned',
        },
        whenFalse: {
          key: 'caps:dishwasher.state.filterCleaningDue.whenFalse',
          en: 'When the filter reminder of {device} clears',
        },
        icon: 'funnel',
      },
      {
        kind: 'boolean',
        field: 'machineCareDue',
        label: { key: 'caps:dishwasher.state.machineCareDue.label', en: 'Machine care due' },
        whenTrue: {
          key: 'caps:dishwasher.state.machineCareDue.whenTrue',
          en: 'When {device} asks for a machine-care cycle',
        },
        whenFalse: {
          key: 'caps:dishwasher.state.machineCareDue.whenFalse',
          en: 'When the machine-care reminder of {device} clears',
        },
        icon: 'wrench',
      },
    ],
  },
  'pet-feeder': {
    scope: 'device',
    noun: { key: 'caps:pet-feeder.noun', en: 'Pet feeder' },
    actions: [
      {
        id: 'petFeeder.feed',
        method: 'feed',
        label: { key: 'caps:pet-feeder.actions.petFeeder.feed.label', en: 'Feed' },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.feed.phrase',
          en: 'Dispense {grams} from {device}',
        },
        icon: 'paw-print',
        openArgs: [
          {
            key: 'grams',
            label: {
              key: 'caps:pet-feeder.actions.petFeeder.feed.openArgs.grams.label',
              en: 'Grams',
            },
            offer: { kind: 'number', min: 4, max: 200, step: 1, unit: 'g', quantity: 'mass' },
            optional: true,
          },
        ],
        hold: { effects: [{ field: 'feeding', value: true }], holdMs: 10000 },
      },
      {
        id: 'petFeeder.feedHoppers',
        method: 'feed',
        label: {
          key: 'caps:pet-feeder.actions.petFeeder.feedHoppers.label',
          en: 'Feed from both hoppers',
        },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.feedHoppers.phrase',
          en: 'Dispense {hopper1} and {hopper2} from {device}',
        },
        icon: 'paw-print',
        openArgs: [
          {
            key: 'hopper1',
            label: {
              key: 'caps:pet-feeder.actions.petFeeder.feedHoppers.openArgs.hopper1.label',
              en: 'Hopper 1',
            },
            offer: { kind: 'number', min: 4, max: 200, step: 1, unit: 'g', quantity: 'mass' },
            optional: true,
          },
          {
            key: 'hopper2',
            label: {
              key: 'caps:pet-feeder.actions.petFeeder.feedHoppers.openArgs.hopper2.label',
              en: 'Hopper 2',
            },
            offer: { kind: 'number', min: 4, max: 200, step: 1, unit: 'g', quantity: 'mass' },
            optional: true,
          },
        ],
        hold: { effects: [{ field: 'feeding', value: true }], holdMs: 10000 },
      },
      {
        id: 'petFeeder.cancelFeed',
        method: 'cancelFeed',
        label: { key: 'caps:pet-feeder.actions.petFeeder.cancelFeed.label', en: 'Cancel feeding' },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.cancelFeed.phrase',
          en: 'Cancel the feeding on {device}',
        },
        icon: 'circle-x',
      },
      {
        id: 'petFeeder.callPet',
        method: 'callPet',
        label: { key: 'caps:pet-feeder.actions.petFeeder.callPet.label', en: 'Call pet' },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.callPet.phrase',
          en: 'Call your pet with {device}',
        },
        icon: 'megaphone',
      },
      {
        id: 'petFeeder.playSound',
        method: 'playSound',
        label: { key: 'caps:pet-feeder.actions.petFeeder.playSound.label', en: 'Play sound' },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.playSound.phrase',
          en: 'Play sound {soundId} on {device}',
        },
        icon: 'volume-2',
        openArgs: [
          {
            key: 'soundId',
            label: {
              key: 'caps:pet-feeder.actions.petFeeder.playSound.openArgs.soundId.label',
              en: 'Sound',
            },
            offer: { kind: 'number', min: 0, step: 1 },
          },
        ],
      },
      {
        id: 'petFeeder.resetDesiccant',
        method: 'resetDesiccant',
        label: {
          key: 'caps:pet-feeder.actions.petFeeder.resetDesiccant.label',
          en: 'Desiccant replaced',
        },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.resetDesiccant.phrase',
          en: 'Mark the desiccant of {device} as replaced',
        },
        icon: 'refresh-cw',
      },
      {
        id: 'petFeeder.foodReplenished',
        method: 'markFoodReplenished',
        label: {
          key: 'caps:pet-feeder.actions.petFeeder.foodReplenished.label',
          en: 'Food refilled',
        },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.foodReplenished.phrase',
          en: 'Mark {device} as refilled',
        },
        icon: 'package',
      },
      {
        id: 'petFeeder.childLockOn',
        method: 'setChildLock',
        label: { key: 'caps:pet-feeder.actions.petFeeder.childLockOn.label', en: 'Child lock on' },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.childLockOn.phrase',
          en: 'Turn on the child lock of {device}',
        },
        icon: 'lock',
        args: { on: true },
        effect: { field: 'childLock', value: true },
      },
      {
        id: 'petFeeder.childLockOff',
        method: 'setChildLock',
        label: { key: 'caps:pet-feeder.actions.petFeeder.childLockOff.label', en: 'Child lock off' },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.childLockOff.phrase',
          en: 'Turn off the child lock of {device}',
        },
        icon: 'lock-open',
        args: { on: false },
        effect: { field: 'childLock', value: false },
      },
      {
        id: 'petFeeder.lightOn',
        method: 'setIndicatorLight',
        label: { key: 'caps:pet-feeder.actions.petFeeder.lightOn.label', en: 'Indicator light on' },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.lightOn.phrase',
          en: 'Turn on the indicator light of {device}',
        },
        icon: 'lightbulb',
        args: { on: true },
        effect: { field: 'indicatorLight', value: true },
      },
      {
        id: 'petFeeder.lightOff',
        method: 'setIndicatorLight',
        label: {
          key: 'caps:pet-feeder.actions.petFeeder.lightOff.label',
          en: 'Indicator light off',
        },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.lightOff.phrase',
          en: 'Turn off the indicator light of {device}',
        },
        icon: 'lightbulb-off',
        args: { on: false },
        effect: { field: 'indicatorLight', value: false },
      },
      {
        id: 'petFeeder.feedSoundOn',
        method: 'setFeedSound',
        label: {
          key: 'caps:pet-feeder.actions.petFeeder.feedSoundOn.label',
          en: 'Feeding sound on',
        },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.feedSoundOn.phrase',
          en: 'Turn on the feeding sound of {device}',
        },
        icon: 'volume-2',
        args: { on: true },
        effect: { field: 'feedSound', value: true },
      },
      {
        id: 'petFeeder.feedSoundOff',
        method: 'setFeedSound',
        label: {
          key: 'caps:pet-feeder.actions.petFeeder.feedSoundOff.label',
          en: 'Feeding sound off',
        },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.feedSoundOff.phrase',
          en: 'Turn off the feeding sound of {device}',
        },
        icon: 'volume-x',
        args: { on: false },
        effect: { field: 'feedSound', value: false },
      },
      {
        id: 'petFeeder.volume',
        method: 'setVolume',
        label: { key: 'caps:pet-feeder.actions.petFeeder.volume.label', en: 'Set volume' },
        phrase: {
          key: 'caps:pet-feeder.actions.petFeeder.volume.phrase',
          en: 'Set the volume of {device} to {level}',
        },
        icon: 'volume-2',
        openArgs: [
          {
            key: 'level',
            label: {
              key: 'caps:pet-feeder.actions.petFeeder.volume.openArgs.level.label',
              en: 'Volume',
            },
            offer: { kind: 'number', min: 0, step: 1 },
          },
        ],
        effect: { field: 'volume', fromArg: 'level' },
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'lowFood',
        label: { key: 'caps:pet-feeder.state.lowFood.label', en: 'Food low' },
        whenTrue: {
          key: 'caps:pet-feeder.state.lowFood.whenTrue',
          en: 'When {device} runs low on food',
        },
        whenFalse: {
          key: 'caps:pet-feeder.state.lowFood.whenFalse',
          en: 'When {device} has enough food again',
        },
        icon: 'package',
      },
      {
        kind: 'boolean',
        field: 'feeding',
        label: { key: 'caps:pet-feeder.state.feeding.label', en: 'Feeding' },
        whenTrue: {
          key: 'caps:pet-feeder.state.feeding.whenTrue',
          en: 'When {device} starts feeding',
        },
        whenFalse: {
          key: 'caps:pet-feeder.state.feeding.whenFalse',
          en: 'When {device} finishes feeding',
        },
        icon: 'paw-print',
      },
      {
        kind: 'numeric',
        field: 'desiccantLeftDays',
        quantity: {
          key: 'caps:pet-feeder.state.desiccantLeftDays.quantity',
          en: 'the desiccant life',
        },
        label: { key: 'caps:pet-feeder.state.desiccantLeftDays.label', en: 'Desiccant' },
        unit: 'd',
        icon: 'calendar-clock',
      },
    ],
  },
  'pet-fountain': {
    scope: 'device',
    noun: { key: 'caps:pet-fountain.noun', en: 'Pet fountain' },
    actions: [
      {
        id: 'petFountain.pumpOn',
        method: 'setPump',
        label: { key: 'caps:pet-fountain.actions.petFountain.pumpOn.label', en: 'Pump on' },
        phrase: {
          key: 'caps:pet-fountain.actions.petFountain.pumpOn.phrase',
          en: 'Start the pump of {device}',
        },
        icon: 'play',
        args: { on: true },
        effect: { field: 'pumpRunning', value: true },
      },
      {
        id: 'petFountain.pumpOff',
        method: 'setPump',
        label: { key: 'caps:pet-fountain.actions.petFountain.pumpOff.label', en: 'Pump off' },
        phrase: {
          key: 'caps:pet-fountain.actions.petFountain.pumpOff.phrase',
          en: 'Stop the pump of {device}',
        },
        icon: 'square',
        args: { on: false },
        effect: { field: 'pumpRunning', value: false },
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'empty',
        label: { key: 'caps:pet-fountain.state.empty.label', en: 'Tank empty' },
        whenTrue: {
          key: 'caps:pet-fountain.state.empty.whenTrue',
          en: 'When the tank of {device} is empty',
        },
        whenFalse: {
          key: 'caps:pet-fountain.state.empty.whenFalse',
          en: 'When the tank of {device} is refilled',
        },
        icon: 'droplet',
      },
      {
        kind: 'numeric',
        field: 'waterLevel',
        quantity: { key: 'caps:pet-fountain.state.waterLevel.quantity', en: 'the water level' },
        label: { key: 'caps:pet-fountain.state.waterLevel.label', en: 'Water level' },
        unit: '%',
        icon: 'droplets',
      },
    ],
  },
  'pump-cycle': {
    scope: 'device',
    noun: { key: 'caps:pump-cycle.noun', en: 'Pump cycle' },
    actions: [
      {
        id: 'pumpCycle.on',
        method: 'setEnabled',
        label: { key: 'caps:pump-cycle.actions.pumpCycle.on.label', en: 'Pump cycle on' },
        phrase: {
          key: 'caps:pump-cycle.actions.pumpCycle.on.phrase',
          en: 'Run the pump of {device} on its on/off cycle',
        },
        icon: 'timer',
        args: { on: true },
        effect: { field: 'enabled', value: true },
      },
      {
        id: 'pumpCycle.off',
        method: 'setEnabled',
        label: { key: 'caps:pump-cycle.actions.pumpCycle.off.label', en: 'Pump cycle off' },
        phrase: {
          key: 'caps:pump-cycle.actions.pumpCycle.off.phrase',
          en: 'Run the pump of {device} continuously',
        },
        icon: 'timer-off',
        args: { on: false },
        effect: { field: 'enabled', value: false },
      },
      {
        id: 'pumpCycle.onMinutes',
        method: 'setOnMinutes',
        label: { key: 'caps:pump-cycle.actions.pumpCycle.onMinutes.label', en: 'Set pump run time' },
        phrase: {
          key: 'caps:pump-cycle.actions.pumpCycle.onMinutes.phrase',
          en: 'Set the pump of {device} to run {minutes} minutes per cycle',
        },
        icon: 'timer',
        openArgs: [
          {
            key: 'minutes',
            label: {
              key: 'caps:pump-cycle.actions.pumpCycle.onMinutes.openArgs.minutes.label',
              en: 'Minutes',
            },
            offer: { kind: 'number', min: 0, step: 1, unit: 'min' },
          },
        ],
        effect: { field: 'onTime', fromArg: 'minutes', scale: 60 },
      },
      {
        id: 'pumpCycle.offMinutes',
        method: 'setOffMinutes',
        label: {
          key: 'caps:pump-cycle.actions.pumpCycle.offMinutes.label',
          en: 'Set pump rest time',
        },
        phrase: {
          key: 'caps:pump-cycle.actions.pumpCycle.offMinutes.phrase',
          en: 'Set the pump of {device} to rest {minutes} minutes per cycle',
        },
        icon: 'timer-off',
        openArgs: [
          {
            key: 'minutes',
            label: {
              key: 'caps:pump-cycle.actions.pumpCycle.offMinutes.openArgs.minutes.label',
              en: 'Minutes',
            },
            offer: { kind: 'number', min: 0, step: 1, unit: 'min' },
          },
        ],
        effect: { field: 'offTime', fromArg: 'minutes', scale: 60 },
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'enabled',
        label: { key: 'caps:pump-cycle.state.enabled.label', en: 'Pump cycle' },
        whenTrue: {
          key: 'caps:pump-cycle.state.enabled.whenTrue',
          en: 'When {device} starts running its pump on a cycle',
        },
        whenFalse: {
          key: 'caps:pump-cycle.state.enabled.whenFalse',
          en: 'When {device} runs its pump continuously',
        },
        icon: 'timer',
      },
    ],
  },
  'media-player': {
    scope: 'device',
    noun: { key: 'caps:media-player.noun', en: 'Media player' },
    actions: [
      {
        id: 'media.turnOn',
        method: 'turnOn',
        label: { key: 'caps:media-player.actions.media.turnOn.label', en: 'Turn on' },
        phrase: { key: 'caps:media-player.actions.media.turnOn.phrase', en: 'Turn on {device}' },
        icon: 'power',
      },
      {
        id: 'media.turnOff',
        method: 'turnOff',
        label: { key: 'caps:media-player.actions.media.turnOff.label', en: 'Turn off' },
        phrase: { key: 'caps:media-player.actions.media.turnOff.phrase', en: 'Turn off {device}' },
        icon: 'power',
      },
      {
        id: 'media.volumeUp',
        method: 'volumeUp',
        label: { key: 'caps:media-player.actions.media.volumeUp.label', en: 'Volume up' },
        phrase: {
          key: 'caps:media-player.actions.media.volumeUp.phrase',
          en: 'Raise the volume of {device}',
        },
        icon: 'volume-2',
      },
      {
        id: 'media.volumeDown',
        method: 'volumeDown',
        label: { key: 'caps:media-player.actions.media.volumeDown.label', en: 'Volume down' },
        phrase: {
          key: 'caps:media-player.actions.media.volumeDown.phrase',
          en: 'Lower the volume of {device}',
        },
        icon: 'volume-2',
      },
      {
        id: 'media.channelUp',
        method: 'channelUp',
        label: { key: 'caps:media-player.actions.media.channelUp.label', en: 'Channel up' },
        phrase: {
          key: 'caps:media-player.actions.media.channelUp.phrase',
          en: 'Go to the next channel on {device}',
        },
        icon: 'skip-forward',
      },
      {
        id: 'media.channelDown',
        method: 'channelDown',
        label: { key: 'caps:media-player.actions.media.channelDown.label', en: 'Channel down' },
        phrase: {
          key: 'caps:media-player.actions.media.channelDown.phrase',
          en: 'Go to the previous channel on {device}',
        },
        icon: 'skip-back',
      },
      {
        id: 'media.play',
        method: 'play',
        label: { key: 'caps:media-player.actions.media.play.label', en: 'Play' },
        phrase: { key: 'caps:media-player.actions.media.play.phrase', en: 'Play on {device}' },
        icon: 'play',
        effect: { field: 'state', value: 'playing' },
      },
      {
        id: 'media.pause',
        method: 'pause',
        label: { key: 'caps:media-player.actions.media.pause.label', en: 'Pause media' },
        phrase: { key: 'caps:media-player.actions.media.pause.phrase', en: 'Pause {device}' },
        icon: 'pause',
        effect: { field: 'state', value: 'paused' },
      },
      {
        id: 'media.stop',
        method: 'stop',
        label: { key: 'caps:media-player.actions.media.stop.label', en: 'Stop media' },
        phrase: { key: 'caps:media-player.actions.media.stop.phrase', en: 'Stop {device}' },
        icon: 'square',
      },
      {
        id: 'media.next',
        method: 'next',
        label: { key: 'caps:media-player.actions.media.next.label', en: 'Next track' },
        phrase: {
          key: 'caps:media-player.actions.media.next.phrase',
          en: 'Skip to the next track on {device}',
        },
        icon: 'skip-forward',
      },
      {
        id: 'media.previous',
        method: 'previous',
        label: { key: 'caps:media-player.actions.media.previous.label', en: 'Previous track' },
        phrase: {
          key: 'caps:media-player.actions.media.previous.phrase',
          en: 'Go back to the previous track on {device}',
        },
        icon: 'skip-back',
      },
      {
        id: 'media.volume',
        method: 'setVolume',
        label: { key: 'caps:media-player.actions.media.volume.label', en: 'Set volume' },
        phrase: {
          key: 'caps:media-player.actions.media.volume.phrase',
          en: 'Set the volume of {device} to {volumeLevel}',
        },
        icon: 'volume-2',
        openArgs: [
          {
            key: 'volumeLevel',
            label: {
              key: 'caps:media-player.actions.media.volume.openArgs.volumeLevel.label',
              en: 'Volume',
            },
            offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
          },
        ],
        effect: { field: 'volumeLevel', fromArg: 'volumeLevel' },
      },
      {
        id: 'media.mute',
        method: 'setMute',
        label: { key: 'caps:media-player.actions.media.mute.label', en: 'Mute' },
        phrase: { key: 'caps:media-player.actions.media.mute.phrase', en: 'Mute {device}' },
        icon: 'volume-x',
        args: { muted: true },
        effect: { field: 'isMuted', value: true },
      },
      {
        id: 'media.unmute',
        method: 'setMute',
        label: { key: 'caps:media-player.actions.media.unmute.label', en: 'Unmute' },
        phrase: { key: 'caps:media-player.actions.media.unmute.phrase', en: 'Unmute {device}' },
        icon: 'volume-2',
        args: { muted: false },
        effect: { field: 'isMuted', value: false },
      },
      {
        id: 'media.shuffleOn',
        method: 'setShuffle',
        label: { key: 'caps:media-player.actions.media.shuffleOn.label', en: 'Shuffle on' },
        phrase: {
          key: 'caps:media-player.actions.media.shuffleOn.phrase',
          en: 'Turn on shuffle on {device}',
        },
        icon: 'shuffle',
        args: { shuffle: true },
        effect: { field: 'shuffle', value: true },
      },
      {
        id: 'media.shuffleOff',
        method: 'setShuffle',
        label: { key: 'caps:media-player.actions.media.shuffleOff.label', en: 'Shuffle off' },
        phrase: {
          key: 'caps:media-player.actions.media.shuffleOff.phrase',
          en: 'Turn off shuffle on {device}',
        },
        icon: 'shuffle',
        args: { shuffle: false },
        effect: { field: 'shuffle', value: false },
      },
      {
        id: 'media.repeat',
        method: 'setRepeat',
        label: { key: 'caps:media-player.actions.media.repeat.label', en: 'Set repeat' },
        phrase: {
          key: 'caps:media-player.actions.media.repeat.phrase',
          en: 'Set repeat on {device} to {repeat}',
        },
        icon: 'repeat',
        openArgs: [
          {
            key: 'repeat',
            label: {
              key: 'caps:media-player.actions.media.repeat.openArgs.repeat.label',
              en: 'Repeat',
            },
            offer: {
              kind: 'enum',
              values: [
                {
                  value: 'off',
                  label: {
                    key: 'caps:media-player.actions.media.repeat.openArgs.repeat.offer.values.off.label',
                    en: 'Off',
                  },
                },
                {
                  value: 'all',
                  label: {
                    key: 'caps:media-player.actions.media.repeat.openArgs.repeat.offer.values.all.label',
                    en: 'All',
                  },
                },
                {
                  value: 'one',
                  label: {
                    key: 'caps:media-player.actions.media.repeat.openArgs.repeat.offer.values.one.label',
                    en: 'One track',
                  },
                },
              ],
            },
          },
        ],
        effect: { field: 'repeat', fromArg: 'repeat' },
      },
      {
        id: 'media.source',
        method: 'selectSource',
        label: { key: 'caps:media-player.actions.media.source.label', en: 'Select source' },
        phrase: {
          key: 'caps:media-player.actions.media.source.phrase',
          en: 'Switch {device} to {source}',
        },
        icon: 'cast',
        openArgs: [
          {
            key: 'source',
            label: {
              key: 'caps:media-player.actions.media.source.openArgs.source.label',
              en: 'Source',
            },
            offer: { kind: 'dynamic', from: 'status', field: 'availableSources' },
          },
        ],
        effect: { field: 'source', fromArg: 'source' },
      },
      {
        id: 'media.key',
        method: 'sendKey',
        label: { key: 'caps:media-player.actions.media.key.label', en: 'Press key' },
        phrase: { key: 'caps:media-player.actions.media.key.phrase', en: 'Press {key} on {device}' },
        icon: 'tv',
        openArgs: [
          {
            key: 'key',
            label: { key: 'caps:media-player.actions.media.key.openArgs.key.label', en: 'Key' },
            offer: { kind: 'dynamic', from: 'method', method: 'listKeys' },
          },
        ],
      },
      {
        id: 'media.seek',
        method: 'seek',
        label: { key: 'caps:media-player.actions.media.seek.label', en: 'Seek' },
        phrase: {
          key: 'caps:media-player.actions.media.seek.phrase',
          en: 'Move {device} to {position}',
        },
        icon: 'fast-forward',
        openArgs: [
          {
            key: 'position',
            label: {
              key: 'caps:media-player.actions.media.seek.openArgs.position.label',
              en: 'Position',
            },
            offer: { kind: 'number', min: 0, step: 1000, unit: 'ms' },
          },
        ],
      },
      {
        id: 'media.playMedia',
        method: 'playMedia',
        label: { key: 'caps:media-player.actions.media.playMedia.label', en: 'Play media' },
        phrase: {
          key: 'caps:media-player.actions.media.playMedia.phrase',
          en: 'Play {mediaId} on {device}',
        },
        icon: 'music',
        openArgs: [
          {
            key: 'mediaId',
            label: {
              key: 'caps:media-player.actions.media.playMedia.openArgs.mediaId.label',
              en: 'Media',
            },
            offer: { kind: 'text' },
          },
          {
            key: 'mediaType',
            label: {
              key: 'caps:media-player.actions.media.playMedia.openArgs.mediaType.label',
              en: 'Media type',
            },
            offer: { kind: 'text' },
          },
        ],
      },
    ],
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: { key: 'caps:media-player.state.state.label', en: 'Playback' },
        values: [
          {
            value: 'off',
            label: { key: 'caps:media-player.state.state.values.off.label', en: 'Off' },
            phrase: {
              key: 'caps:media-player.state.state.values.off.phrase',
              en: 'When {device} turns off',
            },
          },
          {
            value: 'on',
            label: { key: 'caps:media-player.state.state.values.on.label', en: 'On' },
            phrase: {
              key: 'caps:media-player.state.state.values.on.phrase',
              en: 'When {device} turns on',
            },
          },
          {
            value: 'idle',
            label: { key: 'caps:media-player.state.state.values.idle.label', en: 'Idle' },
          },
          {
            value: 'playing',
            label: { key: 'caps:media-player.state.state.values.playing.label', en: 'Playing' },
            phrase: {
              key: 'caps:media-player.state.state.values.playing.phrase',
              en: 'When {device} starts playing',
            },
          },
          {
            value: 'paused',
            label: { key: 'caps:media-player.state.state.values.paused.label', en: 'Paused' },
            phrase: {
              key: 'caps:media-player.state.state.values.paused.phrase',
              en: 'When {device} is paused',
            },
          },
          {
            value: 'buffering',
            label: { key: 'caps:media-player.state.state.values.buffering.label', en: 'Buffering' },
          },
          {
            value: 'standby',
            label: { key: 'caps:media-player.state.state.values.standby.label', en: 'Standby' },
          },
        ],
        icon: 'music',
      },
      {
        kind: 'numeric',
        field: 'volumeLevel',
        quantity: { key: 'caps:media-player.state.volumeLevel.quantity', en: 'the volume' },
        label: { key: 'caps:media-player.state.volumeLevel.label', en: 'Volume' },
        unit: '%',
        icon: 'volume-2',
      },
      {
        kind: 'boolean',
        field: 'isMuted',
        label: { key: 'caps:media-player.state.isMuted.label', en: 'Muted' },
        whenTrue: { key: 'caps:media-player.state.isMuted.whenTrue', en: 'When {device} is muted' },
        whenFalse: {
          key: 'caps:media-player.state.isMuted.whenFalse',
          en: 'When {device} is unmuted',
        },
        icon: 'volume-x',
      },
      {
        kind: 'value',
        field: 'source',
        label: { key: 'caps:media-player.state.source.label', en: 'Source' },
        offer: { kind: 'dynamic', from: 'status', field: 'availableSources' },
        icon: 'cast',
      },
    ],
  },
  'consumables': {
    scope: 'device',
    noun: { key: 'caps:consumables.noun', en: 'Consumables' },
    actions: [
      {
        id: 'consumables.reset',
        method: 'reset',
        label: { key: 'caps:consumables.actions.consumables.reset.label', en: 'Mark as replaced' },
        phrase: {
          key: 'caps:consumables.actions.consumables.reset.phrase',
          en: 'Mark {key} as replaced on {device}',
        },
        icon: 'refresh-cw',
        openArgs: [
          {
            key: 'key',
            label: {
              key: 'caps:consumables.actions.consumables.reset.openArgs.key.label',
              en: 'Consumable',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              field: 'items',
              valueKey: 'key',
              labelKey: 'label',
              where: { key: 'resettable', equals: true },
            },
          },
        ],
      },
    ],
  },
  'navigation': {
    scope: 'device',
    noun: { key: 'caps:navigation.noun', en: 'Robot movement' },
    actions: [
      {
        id: 'navigation.stop',
        method: 'stop',
        label: { key: 'caps:navigation.actions.navigation.stop.label', en: 'Stop' },
        phrase: { key: 'caps:navigation.actions.navigation.stop.phrase', en: 'Stop {device}' },
        icon: 'square',
      },
      {
        id: 'navigation.runAction',
        method: 'runAction',
        label: { key: 'caps:navigation.actions.navigation.runAction.label', en: 'Run a routine' },
        phrase: {
          key: 'caps:navigation.actions.navigation.runAction.phrase',
          en: 'Have {device} {actionId}',
        },
        icon: 'bot',
        openArgs: [
          {
            key: 'actionId',
            label: {
              key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.label',
              en: 'Routine',
            },
            offer: {
              kind: 'enum',
              values: [
                {
                  value: 'goHome',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.goHome.label',
                    en: 'go home',
                  },
                },
                {
                  value: 'locate',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.locate.label',
                    en: 'beep so you can find it',
                  },
                },
                {
                  value: 'spotClean',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.spotClean.label',
                    en: 'clean this spot',
                  },
                },
                {
                  value: 'findPet',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.findPet.label',
                    en: 'find the pet',
                  },
                },
                {
                  value: 'personFollow',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.personFollow.label',
                    en: 'follow a person',
                  },
                },
                {
                  value: 'stop',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.stop.label',
                    en: 'stop',
                  },
                },
                {
                  value: 'startClean',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.startClean.label',
                    en: 'start cleaning',
                  },
                },
                {
                  value: 'pauseClean',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.pauseClean.label',
                    en: 'pause cleaning',
                  },
                },
                {
                  value: 'dockWash',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.dockWash.label',
                    en: 'wash the mop at the dock',
                  },
                },
                {
                  value: 'autoEmpty',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.autoEmpty.label',
                    en: 'empty the bin at the dock',
                  },
                },
                {
                  value: 'flashOn',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.flashOn.label',
                    en: 'turn the flash on',
                  },
                },
                {
                  value: 'flashOff',
                  label: {
                    key: 'caps:navigation.actions.navigation.runAction.openArgs.actionId.offer.values.flashOff.label',
                    en: 'turn the flash off',
                  },
                },
              ],
            },
          },
        ],
      },
      {
        id: 'navigation.playSound',
        method: 'playSound',
        label: { key: 'caps:navigation.actions.navigation.playSound.label', en: 'Play sound' },
        phrase: {
          key: 'caps:navigation.actions.navigation.playSound.phrase',
          en: 'Play {soundId} on {device}',
        },
        icon: 'volume-2',
        openArgs: [
          {
            key: 'soundId',
            label: {
              key: 'caps:navigation.actions.navigation.playSound.openArgs.soundId.label',
              en: 'Sound',
            },
            offer: {
              kind: 'dynamic',
              from: 'method',
              method: 'listActions',
              valueKey: 'soundId',
              labelKey: 'label',
              where: { key: 'kind', equals: 'sound' },
              valueKind: 'number',
            },
          },
        ],
      },
      {
        id: 'navigation.lightOn',
        method: 'setLightOn',
        label: { key: 'caps:navigation.actions.navigation.lightOn.label', en: 'Light on' },
        phrase: {
          key: 'caps:navigation.actions.navigation.lightOn.phrase',
          en: 'Turn on the light of {device}',
        },
        icon: 'lightbulb',
        args: { on: true },
      },
      {
        id: 'navigation.lightOff',
        method: 'setLightOn',
        label: { key: 'caps:navigation.actions.navigation.lightOff.label', en: 'Light off' },
        phrase: {
          key: 'caps:navigation.actions.navigation.lightOff.phrase',
          en: 'Turn off the light of {device}',
        },
        icon: 'lightbulb-off',
        args: { on: false },
      },
      {
        id: 'navigation.lightAuto',
        method: 'setLightMode',
        label: { key: 'caps:navigation.actions.navigation.lightAuto.label', en: 'Light automatic' },
        phrase: {
          key: 'caps:navigation.actions.navigation.lightAuto.phrase',
          en: 'Set the light of {device} to automatic',
        },
        icon: 'lightbulb',
        args: { mode: 'auto' },
      },
      {
        id: 'navigation.lightLevel',
        method: 'setLightLevel',
        label: { key: 'caps:navigation.actions.navigation.lightLevel.label', en: 'Set light level' },
        phrase: {
          key: 'caps:navigation.actions.navigation.lightLevel.phrase',
          en: 'Set the light of {device} to {level}',
        },
        icon: 'sun-medium',
        openArgs: [
          {
            key: 'level',
            label: {
              key: 'caps:navigation.actions.navigation.lightLevel.openArgs.level.label',
              en: 'Level',
            },
            offer: { kind: 'number', min: 40, max: 100, step: 1, unit: '%' },
          },
        ],
      },
    ],
    notOperatorFacing: {
      move: 'joystick control from the live view — continuous, not a discrete step',
      goToPoint: 'tap-to-go on the live map — the point only means something on that picture',
    },
    state: [
      {
        kind: 'enum',
        field: 'mode',
        label: { key: 'caps:navigation.state.mode.label', en: 'Activity' },
        values: [
          {
            value: 'idle',
            label: { key: 'caps:navigation.state.mode.values.idle.label', en: 'Idle' },
          },
          {
            value: 'cleaning',
            label: { key: 'caps:navigation.state.mode.values.cleaning.label', en: 'Cleaning' },
          },
          {
            value: 'spot',
            label: { key: 'caps:navigation.state.mode.values.spot.label', en: 'Spot cleaning' },
          },
          {
            value: 'following',
            label: { key: 'caps:navigation.state.mode.values.following.label', en: 'Following' },
          },
          {
            value: 'goto',
            label: { key: 'caps:navigation.state.mode.values.goto.label', en: 'Moving to a point' },
          },
          {
            value: 'returning',
            label: { key: 'caps:navigation.state.mode.values.returning.label', en: 'Returning' },
          },
          {
            value: 'paused',
            label: { key: 'caps:navigation.state.mode.values.paused.label', en: 'Paused' },
          },
          {
            value: 'unknown',
            label: { key: 'caps:navigation.state.mode.values.unknown.label', en: 'Unknown' },
          },
        ],
        icon: 'bot',
      },
    ],
    events: {
      onStatusChanged: { notOperatorFacing: 'the `mode` state trigger reads the same change' },
    },
  },
  'script-runner': {
    scope: 'device',
    noun: { key: 'caps:script-runner.noun', en: 'Script' },
    actions: [
      {
        id: 'script.run',
        method: 'run',
        label: { key: 'caps:script-runner.actions.script.run.label', en: 'Run script' },
        phrase: { key: 'caps:script-runner.actions.script.run.phrase', en: 'Run {device}' },
        icon: 'scroll-text',
        hold: { effects: [{ field: 'isRunning', value: true }], holdMs: 10000 },
      },
      {
        id: 'script.stop',
        method: 'stop',
        label: { key: 'caps:script-runner.actions.script.stop.label', en: 'Stop script' },
        phrase: { key: 'caps:script-runner.actions.script.stop.phrase', en: 'Stop {device}' },
        icon: 'square',
        effect: { field: 'isRunning', value: false },
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'isRunning',
        label: { key: 'caps:script-runner.state.isRunning.label', en: 'Running' },
        whenTrue: {
          key: 'caps:script-runner.state.isRunning.whenTrue',
          en: 'When {device} starts running',
        },
        whenFalse: {
          key: 'caps:script-runner.state.isRunning.whenFalse',
          en: 'When {device} finishes',
        },
        icon: 'scroll-text',
      },
    ],
  },
  'automation-control': {
    scope: 'device',
    noun: { key: 'caps:automation-control.noun', en: 'Automation' },
    actions: [
      {
        id: 'haAutomation.enable',
        method: 'enable',
        label: {
          key: 'caps:automation-control.actions.haAutomation.enable.label',
          en: 'Enable automation',
        },
        phrase: {
          key: 'caps:automation-control.actions.haAutomation.enable.phrase',
          en: 'Enable {device}',
        },
        icon: 'toggle-right',
        effect: { field: 'enabled', value: true },
      },
      {
        id: 'haAutomation.disable',
        method: 'disable',
        label: {
          key: 'caps:automation-control.actions.haAutomation.disable.label',
          en: 'Disable automation',
        },
        phrase: {
          key: 'caps:automation-control.actions.haAutomation.disable.phrase',
          en: 'Disable {device}',
        },
        icon: 'toggle-left',
        effect: { field: 'enabled', value: false },
      },
      {
        id: 'haAutomation.trigger',
        method: 'trigger',
        label: {
          key: 'caps:automation-control.actions.haAutomation.trigger.label',
          en: 'Trigger automation',
        },
        phrase: {
          key: 'caps:automation-control.actions.haAutomation.trigger.phrase',
          en: 'Run {device} now',
        },
        icon: 'workflow',
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'enabled',
        label: { key: 'caps:automation-control.state.enabled.label', en: 'Enabled' },
        whenTrue: {
          key: 'caps:automation-control.state.enabled.whenTrue',
          en: 'When {device} is enabled',
        },
        whenFalse: {
          key: 'caps:automation-control.state.enabled.whenFalse',
          en: 'When {device} is disabled',
        },
        icon: 'toggle-right',
      },
      {
        kind: 'boolean',
        field: 'isRunning',
        label: { key: 'caps:automation-control.state.isRunning.label', en: 'Running' },
        whenTrue: {
          key: 'caps:automation-control.state.isRunning.whenTrue',
          en: 'When {device} starts running',
        },
        whenFalse: {
          key: 'caps:automation-control.state.isRunning.whenFalse',
          en: 'When {device} finishes',
        },
        icon: 'workflow',
      },
    ],
  },
  'notifier': {
    scope: 'device',
    noun: { key: 'caps:notifier.noun', en: 'Notifier' },
    actions: [
      {
        id: 'notifier.send',
        method: 'send',
        label: { key: 'caps:notifier.actions.notifier.send.label', en: 'Send a notification' },
        phrase: {
          key: 'caps:notifier.actions.notifier.send.phrase',
          en: 'Send “{body}” through {device}',
        },
        icon: 'send',
        openArgs: [
          {
            key: 'title',
            label: { key: 'caps:notifier.actions.notifier.send.openArgs.title.label', en: 'Title' },
            offer: { kind: 'text' },
            optional: true,
          },
          {
            key: 'body',
            label: { key: 'caps:notifier.actions.notifier.send.openArgs.body.label', en: 'Message' },
            offer: { kind: 'text' },
          },
          {
            key: 'priority',
            label: {
              key: 'caps:notifier.actions.notifier.send.openArgs.priority.label',
              en: 'Priority',
            },
            offer: {
              kind: 'enum',
              values: [
                {
                  value: 'min',
                  label: {
                    key: 'caps:notifier.actions.notifier.send.openArgs.priority.offer.values.min.label',
                    en: 'Minimal',
                  },
                },
                {
                  value: 'low',
                  label: {
                    key: 'caps:notifier.actions.notifier.send.openArgs.priority.offer.values.low.label',
                    en: 'Low',
                  },
                },
                {
                  value: 'normal',
                  label: {
                    key: 'caps:notifier.actions.notifier.send.openArgs.priority.offer.values.normal.label',
                    en: 'Normal',
                  },
                },
                {
                  value: 'high',
                  label: {
                    key: 'caps:notifier.actions.notifier.send.openArgs.priority.offer.values.high.label',
                    en: 'High',
                  },
                },
              ],
            },
            optional: true,
          },
        ],
      },
    ],
    events: {
      onSent: {
        notOperatorFacing: 'a delivery receipt of a send this system made — not a fact about the world',
      },
    },
  },
  'running-state': {
    scope: 'device',
    noun: { key: 'caps:running-state.noun', en: 'Running' },
    state: [
      {
        kind: 'boolean',
        field: 'running',
        label: { key: 'caps:running-state.state.running.label', en: 'Running' },
        whenTrue: { key: 'caps:running-state.state.running.whenTrue', en: 'When {device} starts' },
        whenFalse: {
          key: 'caps:running-state.state.running.whenFalse',
          en: 'When {device} finishes',
        },
        icon: 'play',
      },
    ],
    events: {
      onStarted: {
        category: EventCategory.RunningStarted,
        label: { key: 'caps:running-state.events.onStarted.label', en: 'Started running' },
        phrase: {
          key: 'caps:running-state.events.onStarted.phrase',
          en: 'When {device} starts running',
        },
        icon: 'play',
      },
      onFinished: {
        category: EventCategory.RunningFinished,
        label: { key: 'caps:running-state.events.onFinished.label', en: 'Finished' },
        phrase: { key: 'caps:running-state.events.onFinished.phrase', en: 'When {device} finishes' },
        icon: 'square',
      },
    },
    overrides: {
      byType: {
        [DeviceType.Washer]: {
          state: {
            running: {
              whenTrue: {
                key: 'caps:running-state.overrides.byType.washer.state.running.whenTrue',
                en: 'When the washing machine starts',
              },
              whenFalse: {
                key: 'caps:running-state.overrides.byType.washer.state.running.whenFalse',
                en: 'When the washing machine has finished',
              },
            },
          },
          events: {
            onStarted: {
              phrase: {
                key: 'caps:running-state.overrides.byType.washer.events.onStarted.phrase',
                en: 'When the washing machine starts',
              },
            },
            onFinished: {
              phrase: {
                key: 'caps:running-state.overrides.byType.washer.events.onFinished.phrase',
                en: 'When the washing machine has finished',
              },
            },
          },
        },
        [DeviceType.Dryer]: {
          state: {
            running: {
              whenTrue: {
                key: 'caps:running-state.overrides.byType.dryer.state.running.whenTrue',
                en: 'When the dryer starts',
              },
              whenFalse: {
                key: 'caps:running-state.overrides.byType.dryer.state.running.whenFalse',
                en: 'When the dryer has finished',
              },
            },
          },
          events: {
            onStarted: {
              phrase: {
                key: 'caps:running-state.overrides.byType.dryer.events.onStarted.phrase',
                en: 'When the dryer starts',
              },
            },
            onFinished: {
              phrase: {
                key: 'caps:running-state.overrides.byType.dryer.events.onFinished.phrase',
                en: 'When the dryer has finished',
              },
            },
          },
        },
        [DeviceType.Dishwasher]: {
          state: {
            running: {
              whenTrue: {
                key: 'caps:running-state.overrides.byType.dishwasher.state.running.whenTrue',
                en: 'When the dishwasher starts',
              },
              whenFalse: {
                key: 'caps:running-state.overrides.byType.dishwasher.state.running.whenFalse',
                en: 'When the dishwasher has finished',
              },
            },
          },
          events: {
            onStarted: {
              phrase: {
                key: 'caps:running-state.overrides.byType.dishwasher.events.onStarted.phrase',
                en: 'When the dishwasher starts',
              },
            },
            onFinished: {
              phrase: {
                key: 'caps:running-state.overrides.byType.dishwasher.events.onFinished.phrase',
                en: 'When the dishwasher has finished',
              },
            },
          },
        },
      },
    },
  },
  'device-runs': {
    scope: 'device',
    noun: { key: 'caps:device-runs.noun', en: 'Runs' },
    events: {
      onRunOpened: {
        notOperatorFacing: 'the durable record of a run that the running-state start flip already announces',
      },
      onRunClosed: {
        notOperatorFacing: 'the durable record of a run that the running-state finish flip already announces',
      },
    },
  },
  'device-transitions': {
    scope: 'device',
    noun: { key: 'caps:device-transitions.noun', en: 'Transitions' },
  },
  'timed-run': {
    scope: 'device',
    noun: { key: 'caps:timed-run.noun', en: 'Timed run' },
    actions: [
      {
        id: 'timedRun.cancel',
        method: 'cancel',
        label: { key: 'caps:timed-run.actions.timedRun.cancel.label', en: 'Cancel the timer' },
        phrase: {
          key: 'caps:timed-run.actions.timedRun.cancel.phrase',
          en: 'Cancel the pending switch-off of {device}',
        },
        icon: 'timer-off',
      },
    ],
    notOperatorFacing: {
      setSettings: 'the one-tap duration next to the Run button — a preference, the run itself is runFor',
      runFor: 'the Run button and the timers of a device card: a person starting a run; in a menu it is "Turn on" with its "Turn off" option (D1315)',
      turnOnFor: 'how a "Turn on" step with a time runs; the action an operator picks is "Turn on" (D1315)',
      releaseOff: 'an automation taking the switch-off over; an operator picks "Cancel the timer" (D1315)',
    },
    spokenCommands: {
      runFor: { label: { key: 'caps:timed-run.spokenCommands.runFor.label', en: 'Run for a time' } },
      turnOnFor: {
        label: { key: 'caps:timed-run.spokenCommands.turnOnFor.label', en: 'Turn on for a time' },
      },
    },
  },
  'do-not-disturb': {
    scope: 'device',
    noun: { key: 'caps:do-not-disturb.noun', en: 'Do not disturb' },
    actions: [
      {
        id: 'dnd.on',
        method: 'setEnabled',
        label: { key: 'caps:do-not-disturb.actions.dnd.on.label', en: 'Do not disturb on' },
        phrase: {
          key: 'caps:do-not-disturb.actions.dnd.on.phrase',
          en: 'Turn on Do not disturb on {device}',
        },
        icon: 'bell-off',
        args: { enabled: true },
      },
      {
        id: 'dnd.off',
        method: 'setEnabled',
        label: { key: 'caps:do-not-disturb.actions.dnd.off.label', en: 'Do not disturb off' },
        phrase: {
          key: 'caps:do-not-disturb.actions.dnd.off.phrase',
          en: 'Turn off Do not disturb on {device}',
        },
        icon: 'bell',
        args: { enabled: false },
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'enabled',
        label: { key: 'caps:do-not-disturb.state.enabled.label', en: 'Do not disturb' },
        whenTrue: {
          key: 'caps:do-not-disturb.state.enabled.whenTrue',
          en: 'When Do not disturb turns on on {device}',
        },
        whenFalse: {
          key: 'caps:do-not-disturb.state.enabled.whenFalse',
          en: 'When Do not disturb turns off on {device}',
        },
        icon: 'bell-off',
      },
    ],
  },
  'update': {
    scope: 'device',
    noun: { key: 'caps:update.noun', en: 'Firmware update' },
    actions: [
      {
        id: 'update.install',
        method: 'installUpdate',
        label: { key: 'caps:update.actions.update.install.label', en: 'Install update' },
        phrase: {
          key: 'caps:update.actions.update.install.phrase',
          en: 'Install the available update on {device}',
        },
        icon: 'download',
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'updateAvailable',
        label: { key: 'caps:update.state.updateAvailable.label', en: 'Update available' },
        whenTrue: {
          key: 'caps:update.state.updateAvailable.whenTrue',
          en: 'When an update is available for {device}',
        },
        whenFalse: {
          key: 'caps:update.state.updateAvailable.whenFalse',
          en: 'When {device} is up to date',
        },
        icon: 'download',
      },
      {
        kind: 'boolean',
        field: 'updatable',
        label: { key: 'caps:update.state.updatable.label', en: 'Supports firmware updates' },
        whenTrue: {
          key: 'caps:update.state.updatable.whenTrue',
          en: 'When {device} supports firmware updates',
        },
        whenFalse: {
          key: 'caps:update.state.updatable.whenFalse',
          en: 'When {device} does not support firmware updates',
        },
        icon: 'download',
      },
      {
        kind: 'boolean',
        field: 'inProgress',
        label: { key: 'caps:update.state.inProgress.label', en: 'Updating' },
        whenTrue: {
          key: 'caps:update.state.inProgress.whenTrue',
          en: 'When {device} starts updating',
        },
        whenFalse: {
          key: 'caps:update.state.inProgress.whenFalse',
          en: 'When {device} finishes updating',
        },
        icon: 'loader',
      },
    ],
  },
  'location': { scope: 'device', noun: { key: 'caps:location.noun', en: 'Location' } },
  'vehicle': {
    scope: 'device',
    noun: { key: 'caps:vehicle.noun', en: 'Vehicle' },
    actions: [
      {
        id: 'vehicle.requestRefresh',
        method: 'requestRefresh',
        label: {
          key: 'caps:vehicle.actions.vehicle.requestRefresh.label',
          en: 'Refresh from the car',
        },
        phrase: {
          key: 'caps:vehicle.actions.vehicle.requestRefresh.phrase',
          en: 'Ask {device} for fresh data',
        },
        icon: 'refresh-cw',
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'engineOn',
        label: { key: 'caps:vehicle.state.engineOn.label', en: 'Engine on' },
        whenTrue: {
          key: 'caps:vehicle.state.engineOn.whenTrue',
          en: 'When {device}\'s engine starts',
        },
        whenFalse: {
          key: 'caps:vehicle.state.engineOn.whenFalse',
          en: 'When {device}\'s engine stops',
        },
        icon: 'car',
      },
      {
        kind: 'boolean',
        field: 'trunkOpen',
        label: { key: 'caps:vehicle.state.trunkOpen.label', en: 'Trunk open' },
        whenTrue: {
          key: 'caps:vehicle.state.trunkOpen.whenTrue',
          en: 'When {device}\'s trunk opens',
        },
        whenFalse: {
          key: 'caps:vehicle.state.trunkOpen.whenFalse',
          en: 'When {device}\'s trunk closes',
        },
        icon: 'car',
      },
      {
        kind: 'boolean',
        field: 'hoodOpen',
        label: { key: 'caps:vehicle.state.hoodOpen.label', en: 'Hood open' },
        whenTrue: { key: 'caps:vehicle.state.hoodOpen.whenTrue', en: 'When {device}\'s hood opens' },
        whenFalse: {
          key: 'caps:vehicle.state.hoodOpen.whenFalse',
          en: 'When {device}\'s hood closes',
        },
        icon: 'car',
      },
      {
        kind: 'numeric',
        field: 'range',
        quantity: { key: 'caps:vehicle.state.range.quantity', en: 'the range' },
        label: { key: 'caps:vehicle.state.range.label', en: 'Range' },
        unit: 'm',
        icon: 'gauge',
      },
      {
        kind: 'numeric',
        field: 'auxBatteryLevel',
        quantity: {
          key: 'caps:vehicle.state.auxBatteryLevel.quantity',
          en: 'the 12 V battery level',
        },
        label: { key: 'caps:vehicle.state.auxBatteryLevel.label', en: '12 V battery' },
        unit: '%',
        icon: 'battery',
      },
    ],
  },
  'workload': {
    scope: 'device',
    noun: { key: 'caps:workload.noun', en: 'Workload' },
    actions: [
      {
        id: 'workload.start',
        method: 'start',
        label: { key: 'caps:workload.actions.workload.start.label', en: 'Start' },
        phrase: { key: 'caps:workload.actions.workload.start.phrase', en: 'Start {device}' },
        icon: 'play',
        effect: { field: 'state', value: 'running' },
      },
      {
        id: 'workload.stop',
        method: 'stop',
        label: { key: 'caps:workload.actions.workload.stop.label', en: 'Stop' },
        phrase: { key: 'caps:workload.actions.workload.stop.phrase', en: 'Stop {device}' },
        icon: 'square',
        effect: { field: 'state', value: 'stopped' },
      },
      {
        id: 'workload.restart',
        method: 'restart',
        label: { key: 'caps:workload.actions.workload.restart.label', en: 'Restart' },
        phrase: { key: 'caps:workload.actions.workload.restart.phrase', en: 'Restart {device}' },
        icon: 'rotate-ccw',
      },
      {
        id: 'workload.pause',
        method: 'pause',
        label: { key: 'caps:workload.actions.workload.pause.label', en: 'Pause' },
        phrase: { key: 'caps:workload.actions.workload.pause.phrase', en: 'Pause {device}' },
        icon: 'pause',
        effect: { field: 'state', value: 'paused' },
      },
      {
        id: 'workload.resume',
        method: 'resume',
        label: { key: 'caps:workload.actions.workload.resume.label', en: 'Resume' },
        phrase: { key: 'caps:workload.actions.workload.resume.phrase', en: 'Resume {device}' },
        icon: 'circle-play',
        effect: { field: 'state', value: 'running' },
      },
      {
        id: 'workload.forceStop',
        method: 'forceStop',
        label: { key: 'caps:workload.actions.workload.forceStop.label', en: 'Force stop' },
        phrase: {
          key: 'caps:workload.actions.workload.forceStop.phrase',
          en: 'Force {device} to stop',
        },
        icon: 'octagon-x',
        effect: { field: 'state', value: 'stopped' },
      },
    ],
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: { key: 'caps:workload.state.state.label', en: 'State' },
        values: [
          {
            value: 'running',
            label: { key: 'caps:workload.state.state.values.running.label', en: 'Running' },
            phrase: {
              key: 'caps:workload.state.state.values.running.phrase',
              en: 'When {device} is running',
            },
          },
          {
            value: 'paused',
            label: { key: 'caps:workload.state.state.values.paused.label', en: 'Paused' },
          },
          {
            value: 'stopped',
            label: { key: 'caps:workload.state.state.values.stopped.label', en: 'Stopped' },
            phrase: {
              key: 'caps:workload.state.state.values.stopped.phrase',
              en: 'When {device} is stopped',
            },
          },
          {
            value: 'starting',
            label: { key: 'caps:workload.state.state.values.starting.label', en: 'Starting' },
          },
          {
            value: 'stopping',
            label: { key: 'caps:workload.state.state.values.stopping.label', en: 'Stopping' },
          },
          {
            value: 'crashed',
            label: { key: 'caps:workload.state.state.values.crashed.label', en: 'Crashed' },
            phrase: {
              key: 'caps:workload.state.state.values.crashed.phrase',
              en: 'When {device} has crashed',
            },
          },
        ],
        icon: 'activity',
      },
      {
        kind: 'numeric',
        field: 'resources.cpuPercent',
        quantity: { key: 'caps:workload.state.resources.cpuPercent.quantity', en: 'the CPU use' },
        label: { key: 'caps:workload.state.resources.cpuPercent.label', en: 'CPU' },
        unit: '%',
        icon: 'cpu',
      },
      {
        kind: 'numeric',
        field: 'resources.memoryPercent',
        quantity: {
          key: 'caps:workload.state.resources.memoryPercent.quantity',
          en: 'the memory use',
        },
        label: { key: 'caps:workload.state.resources.memoryPercent.label', en: 'Memory' },
        unit: '%',
        icon: 'memory-stick',
      },
      {
        kind: 'numeric',
        field: 'resources.temperature',
        quantity: {
          key: 'caps:workload.state.resources.temperature.quantity',
          en: 'the temperature',
        },
        label: { key: 'caps:workload.state.resources.temperature.label', en: 'Temperature' },
        unit: '°C',
        icon: 'thermometer',
      },
    ],
    events: {
      onStarted: {
        category: EventCategory.WorkloadStarted,
        label: { key: 'caps:workload.events.onStarted.label', en: 'Started' },
        phrase: { key: 'caps:workload.events.onStarted.phrase', en: 'When {device} starts' },
        icon: 'play',
      },
      onStopped: {
        category: EventCategory.WorkloadStopped,
        label: { key: 'caps:workload.events.onStopped.label', en: 'Stopped' },
        phrase: { key: 'caps:workload.events.onStopped.phrase', en: 'When {device} stops' },
        icon: 'square',
      },
      onCrashed: {
        category: EventCategory.WorkloadCrashed,
        label: { key: 'caps:workload.events.onCrashed.label', en: 'Crashed' },
        phrase: {
          key: 'caps:workload.events.onCrashed.phrase',
          en: 'When {device} stops without being asked',
        },
        icon: 'triangle-alert',
      },
      onRecovered: {
        category: EventCategory.WorkloadRecovered,
        label: { key: 'caps:workload.events.onRecovered.label', en: 'Recovered' },
        phrase: {
          key: 'caps:workload.events.onRecovered.phrase',
          en: 'When {device} runs again after a crash',
        },
        icon: 'heart-pulse',
      },
    },
    overrides: {
      byRole: {
        [DeviceRole.Vm]: {
          actions: { 'workload.start': { icon: 'monitor' } },
          state: { state: { icon: 'monitor' } },
        },
        [DeviceRole.AppContainer]: {
          actions: { 'workload.start': { icon: 'container' } },
          state: { state: { icon: 'container' } },
        },
        [DeviceRole.Lxc]: {
          actions: { 'workload.start': { icon: 'box' } },
          state: { state: { icon: 'box' } },
        },
        [DeviceRole.App]: {
          actions: { 'workload.start': { icon: 'app-window' } },
          state: { state: { icon: 'app-window' } },
        },
        [DeviceRole.Host]: {
          actions: {
            'workload.start': {
              label: {
                key: 'caps:workload.overrides.byRole.host.actions.workload.start.label',
                en: 'Power on',
              },
              phrase: {
                key: 'caps:workload.overrides.byRole.host.actions.workload.start.phrase',
                en: 'Power on {device}',
              },
              icon: 'power',
            },
            'workload.stop': {
              label: {
                key: 'caps:workload.overrides.byRole.host.actions.workload.stop.label',
                en: 'Shut down',
              },
              phrase: {
                key: 'caps:workload.overrides.byRole.host.actions.workload.stop.phrase',
                en: 'Shut down {device}',
              },
              icon: 'power-off',
            },
            'workload.restart': {
              label: {
                key: 'caps:workload.overrides.byRole.host.actions.workload.restart.label',
                en: 'Reboot',
              },
              phrase: {
                key: 'caps:workload.overrides.byRole.host.actions.workload.restart.phrase',
                en: 'Reboot {device}',
              },
              icon: 'refresh-cw',
            },
          },
          state: { state: { icon: 'server' } },
          events: {
            onStarted: {
              label: {
                key: 'caps:workload.overrides.byRole.host.events.onStarted.label',
                en: 'Came online',
              },
              phrase: {
                key: 'caps:workload.overrides.byRole.host.events.onStarted.phrase',
                en: 'When {device} comes online',
              },
              icon: 'server',
            },
            onStopped: {
              label: {
                key: 'caps:workload.overrides.byRole.host.events.onStopped.label',
                en: 'Shut down',
              },
              phrase: {
                key: 'caps:workload.overrides.byRole.host.events.onStopped.phrase',
                en: 'When {device} shuts down',
              },
              icon: 'server-off',
            },
            onCrashed: {
              label: {
                key: 'caps:workload.overrides.byRole.host.events.onCrashed.label',
                en: 'Went down',
              },
              phrase: {
                key: 'caps:workload.overrides.byRole.host.events.onCrashed.phrase',
                en: 'When {device} goes down unexpectedly',
              },
              icon: 'server-crash',
            },
            onRecovered: {
              label: {
                key: 'caps:workload.overrides.byRole.host.events.onRecovered.label',
                en: 'Came online',
              },
              phrase: {
                key: 'caps:workload.overrides.byRole.host.events.onRecovered.phrase',
                en: 'When {device} comes back online after going down',
              },
              icon: 'server',
            },
          },
        },
      },
    },
  },
  'accessories': {
    scope: 'device',
    noun: { key: 'caps:accessories.noun', en: 'Accessories' },
    events: {
      onAccessoriesChanged: {
        notOperatorFacing: 'the device’s child list changed — administration, not a happening',
      },
      onChildVisibilityChanged: {
        notOperatorFacing: 'an operator hid or showed a child — administration, not a happening',
      },
    },
  },
  'audio-analysis': {
    scope: 'device',
    noun: { key: 'caps:audio-analysis.noun', en: 'Audio analysis' },
    events: {
      onAudioLevel: {
        notOperatorFacing: 'a sound-level sample at stream rate; loud-noise rules belong to the detection pipeline',
      },
    },
  },
  'audio-metrics': {
    scope: 'device',
    noun: { key: 'caps:audio-metrics.noun', en: 'Audio metrics' },
  },
  'camera-credentials': {
    scope: 'device',
    noun: { key: 'caps:camera-credentials.noun', en: 'Camera credentials' },
  },
  'camera-grid-layout': {
    scope: 'device',
    noun: { key: 'caps:camera-grid-layout.noun', en: 'Grid layout' },
  },
  'camera-pipeline-config': {
    scope: 'device',
    noun: { key: 'caps:camera-pipeline-config.noun', en: 'Detection settings' },
  },
  'camera-streams': {
    scope: 'device',
    noun: { key: 'caps:camera-streams.noun', en: 'Camera streams' },
    events: {
      onCamStreamsChanged: {
        notOperatorFacing: 'the stream catalog was rebuilt — plumbing, not a happening',
      },
      onProfileSlotsChanged: {
        notOperatorFacing: 'stream profiles were reassigned — plumbing, not a happening',
      },
    },
  },
  'day-night': {
    scope: 'device',
    noun: { key: 'caps:day-night.noun', en: 'Day/night' },
    actions: [
      {
        id: 'dayNight.auto',
        method: 'setSettings',
        label: { key: 'caps:day-night.actions.dayNight.auto.label', en: 'Day/night auto' },
        phrase: {
          key: 'caps:day-night.actions.dayNight.auto.phrase',
          en: 'Let {device} switch day and night by itself',
        },
        icon: 'sun-moon',
        args: { settings: { mode: 'auto' } },
      },
      {
        id: 'dayNight.day',
        method: 'setSettings',
        label: { key: 'caps:day-night.actions.dayNight.day.label', en: 'Day mode' },
        phrase: {
          key: 'caps:day-night.actions.dayNight.day.phrase',
          en: 'Force {device} into day mode',
        },
        icon: 'sun',
        args: { settings: { mode: 'day' } },
      },
      {
        id: 'dayNight.night',
        method: 'setSettings',
        label: { key: 'caps:day-night.actions.dayNight.night.label', en: 'Night mode' },
        phrase: {
          key: 'caps:day-night.actions.dayNight.night.phrase',
          en: 'Force {device} into night mode',
        },
        icon: 'moon',
        args: { settings: { mode: 'night' } },
      },
    ],
    state: [
      {
        kind: 'enum',
        field: 'mode',
        label: { key: 'caps:day-night.state.mode.label', en: 'Day/night mode' },
        values: [
          {
            value: 'auto',
            label: { key: 'caps:day-night.state.mode.values.auto.label', en: 'Automatic' },
          },
          {
            value: 'day',
            label: { key: 'caps:day-night.state.mode.values.day.label', en: 'Day' },
            phrase: {
              key: 'caps:day-night.state.mode.values.day.phrase',
              en: 'When {device} switches to day mode',
            },
          },
          {
            value: 'night',
            label: { key: 'caps:day-night.state.mode.values.night.label', en: 'Night' },
            phrase: {
              key: 'caps:day-night.state.mode.values.night.phrase',
              en: 'When {device} switches to night mode',
            },
          },
          {
            value: 'schedule',
            label: { key: 'caps:day-night.state.mode.values.schedule.label', en: 'Scheduled' },
          },
        ],
        icon: 'sun-moon',
      },
    ],
  },
  'detection-pipeline': {
    scope: 'device',
    noun: { key: 'caps:detection-pipeline.noun', en: 'Detection pipeline' },
  },
  'device-admin-link': {
    scope: 'device',
    noun: { key: 'caps:device-admin-link.noun', en: 'Admin link' },
  },
  'device-extension': {
    scope: 'device',
    noun: { key: 'caps:device-extension.noun', en: 'Device extension' },
  },
  'device-ops': {
    scope: 'device',
    noun: { key: 'caps:device-ops.noun', en: 'Device operations' },
    notOperatorFacing: {
      runAction: 'a provider-defined custom action whose id and input only the addon knows; it reaches the picker through the custom-actions surface, not a fixed phrase',
    },
  },
  'feature-probe': {
    scope: 'device',
    noun: { key: 'caps:feature-probe.noun', en: 'Feature probe' },
    events: {
      onProbeChanged: {
        notOperatorFacing: 'the device’s capabilities were re-probed — plumbing, not a happening',
      },
    },
  },
  'image': { scope: 'device', noun: { key: 'caps:image.noun', en: 'Image' } },
  'image-settings': {
    scope: 'device',
    noun: { key: 'caps:image-settings.noun', en: 'Image settings' },
  },
  'intercom': {
    scope: 'device',
    noun: { key: 'caps:intercom.noun', en: 'Intercom' },
    notOperatorFacing: {
      startSession: 'live-stream session plumbing driven by a viewer, never a discrete step',
      handleAnswer: 'live-stream session plumbing driven by a viewer, never a discrete step',
      stopSession: 'live-stream session plumbing driven by a viewer, never a discrete step',
      startTalkSession: 'two-way talk is a person speaking through the viewer, not an automation step',
      pushTalkAudio: 'live-stream session plumbing driven by a viewer, never a discrete step',
      endTalkSession: 'live-stream session plumbing driven by a viewer, never a discrete step',
    },
    state: [
      {
        kind: 'boolean',
        field: 'talking',
        label: { key: 'caps:intercom.state.talking.label', en: 'Talking' },
        whenTrue: {
          key: 'caps:intercom.state.talking.whenTrue',
          en: 'When someone starts talking through {device}',
        },
        whenFalse: {
          key: 'caps:intercom.state.talking.whenFalse',
          en: 'When the conversation on {device} ends',
        },
        icon: 'mic',
      },
    ],
    events: {
      onStatusChanged: {
        notOperatorFacing: 'the `talking` state trigger phrases both edges of this change',
      },
    },
  },
  'motion-detection': {
    scope: 'device',
    noun: { key: 'caps:motion-detection.noun', en: 'Motion analysis' },
    notOperatorFacing: {
      analyze: 'the pipeline feeds it frames — an internal stage, never called by a person',
      removeCamera: 'pipeline housekeeping when a camera leaves',
      reset: 'pipeline housekeeping',
    },
    events: {
      onMotion: {
        notOperatorFacing: 'the analyzer’s raw verdict; the operator signal is the `motion` cap’s `detected` state',
      },
    },
  },
  'motion-zones': { scope: 'device', noun: { key: 'caps:motion-zones.noun', en: 'Motion zones' } },
  'native-object-detection': {
    scope: 'device',
    noun: { key: 'caps:native-object-detection.noun', en: 'On-camera detection' },
    actions: [
      {
        id: 'nativeDetection.on',
        method: 'setEnabled',
        label: {
          key: 'caps:native-object-detection.actions.nativeDetection.on.label',
          en: 'On-camera detection on',
        },
        phrase: {
          key: 'caps:native-object-detection.actions.nativeDetection.on.phrase',
          en: 'Turn on the on-camera detection of {device}',
        },
        icon: 'scan-eye',
        args: { enabled: true },
      },
      {
        id: 'nativeDetection.off',
        method: 'setEnabled',
        label: {
          key: 'caps:native-object-detection.actions.nativeDetection.off.label',
          en: 'On-camera detection off',
        },
        phrase: {
          key: 'caps:native-object-detection.actions.nativeDetection.off.phrase',
          en: 'Turn off the on-camera detection of {device}',
        },
        icon: 'scan-eye',
        args: { enabled: false },
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'enabled',
        label: {
          key: 'caps:native-object-detection.state.enabled.label',
          en: 'On-camera detection',
        },
        whenTrue: {
          key: 'caps:native-object-detection.state.enabled.whenTrue',
          en: 'When the on-camera detection of {device} is turned on',
        },
        whenFalse: {
          key: 'caps:native-object-detection.state.enabled.whenFalse',
          en: 'When the on-camera detection of {device} is turned off',
        },
        icon: 'scan-eye',
      },
    ],
    events: {
      onDetected: {
        category: EventCategory.DetectionCameraNative,
        label: {
          key: 'caps:native-object-detection.events.onDetected.label',
          en: 'Camera spotted something',
        },
        phrase: {
          key: 'caps:native-object-detection.events.onDetected.phrase',
          en: 'When {device} spots something with its own detector',
        },
        icon: 'scan-eye',
      },
    },
  },
  'osd': {
    scope: 'device',
    noun: { key: 'caps:osd.noun', en: 'On-screen text' },
    events: {
      onStatusChanged: {
        notOperatorFacing: 'an overlay setting changed — configuration, not a happening',
      },
    },
  },
  'pipeline-analytics': {
    scope: 'device',
    noun: { key: 'caps:pipeline-analytics.noun', en: 'Tracking' },
    notOperatorFacing: {
      setTrackFlags: 'curating a recorded track in the review UI, not a live step',
      setTrackFavourite: 'pinning a recorded track in the review UI, not a live step',
      setTrackRelation: 'curating recorded tracks in the review UI, not a live step',
      clearTrackRelation: 'curating recorded tracks in the review UI, not a live step',
      setTrackPurity: 'curating a recorded track in the review UI, not a live step',
    },
    events: {
      onFrameTracked: {
        notOperatorFacing: 'one tracker frame — stream rate, never an automation trigger',
      },
      onTrackStarted: {
        category: EventCategory.PipelineAnalyticsTrackStarted,
        label: {
          key: 'caps:pipeline-analytics.events.onTrackStarted.label',
          en: 'Subject appeared',
        },
        phrase: {
          key: 'caps:pipeline-analytics.events.onTrackStarted.phrase',
          en: 'When {device} starts following a subject',
        },
        icon: 'scan-eye',
      },
      onTrackEnded: {
        category: EventCategory.PipelineAnalyticsTrackEnded,
        label: { key: 'caps:pipeline-analytics.events.onTrackEnded.label', en: 'Subject left' },
        phrase: {
          key: 'caps:pipeline-analytics.events.onTrackEnded.phrase',
          en: 'When a subject leaves the view of {device}',
        },
        icon: 'scan-eye',
      },
      onDetectionEvent: {
        category: EventCategory.PipelineAnalyticsDetectionEvent,
        label: {
          key: 'caps:pipeline-analytics.events.onDetectionEvent.label',
          en: 'Detection event',
        },
        phrase: {
          key: 'caps:pipeline-analytics.events.onDetectionEvent.phrase',
          en: 'When {device} records a detection event',
        },
        icon: 'radar',
      },
      onAudioHeard: {
        notOperatorFacing: 'judged by the automation audio trigger (labels, score, loud threshold) — a bare "audio fired" would run on every sound',
      },
    },
    extraEvents: [
      {
        category: EventCategory.PipelineAnalyticsPackageDelivered,
        label: {
          key: 'caps:pipeline-analytics.extraEvents.pipeline-analytics.package-delivered.label',
          en: 'Package delivered',
        },
        phrase: {
          key: 'caps:pipeline-analytics.extraEvents.pipeline-analytics.package-delivered.phrase',
          en: 'When a package is left in front of {device}',
        },
        icon: 'package',
      },
      {
        category: EventCategory.PipelineAnalyticsPackagePickedUp,
        label: {
          key: 'caps:pipeline-analytics.extraEvents.pipeline-analytics.package-picked-up.label',
          en: 'Package picked up',
        },
        phrase: {
          key: 'caps:pipeline-analytics.extraEvents.pipeline-analytics.package-picked-up.phrase',
          en: 'When a package is picked up in front of {device}',
        },
        icon: 'package-open',
      },
    ],
  },
  'privacy-mask': {
    scope: 'device',
    noun: { key: 'caps:privacy-mask.noun', en: 'Privacy' },
    actions: [
      {
        id: 'privacy.maskOn',
        method: 'setMask',
        label: { key: 'caps:privacy-mask.actions.privacy.maskOn.label', en: 'Privacy mask on' },
        phrase: {
          key: 'caps:privacy-mask.actions.privacy.maskOn.phrase',
          en: 'Cover the privacy zones of {device}',
        },
        icon: 'eye-off',
        args: { patch: { enabled: true } },
      },
      {
        id: 'privacy.maskOff',
        method: 'setMask',
        label: { key: 'caps:privacy-mask.actions.privacy.maskOff.label', en: 'Privacy mask off' },
        phrase: {
          key: 'caps:privacy-mask.actions.privacy.maskOff.phrase',
          en: 'Uncover the privacy zones of {device}',
        },
        icon: 'eye',
        args: { patch: { enabled: false } },
      },
      {
        id: 'privacy.micOn',
        method: 'setAudioEnabled',
        label: { key: 'caps:privacy-mask.actions.privacy.micOn.label', en: 'Microphone on' },
        phrase: {
          key: 'caps:privacy-mask.actions.privacy.micOn.phrase',
          en: 'Turn on the microphone of {device}',
        },
        icon: 'mic',
        args: { enabled: true },
      },
      {
        id: 'privacy.micOff',
        method: 'setAudioEnabled',
        label: { key: 'caps:privacy-mask.actions.privacy.micOff.label', en: 'Microphone off' },
        phrase: {
          key: 'caps:privacy-mask.actions.privacy.micOff.phrase',
          en: 'Turn off the microphone of {device}',
        },
        icon: 'mic-off',
        args: { enabled: false },
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'enabled',
        label: { key: 'caps:privacy-mask.state.enabled.label', en: 'Privacy mask' },
        whenTrue: {
          key: 'caps:privacy-mask.state.enabled.whenTrue',
          en: 'When the privacy mask of {device} is turned on',
        },
        whenFalse: {
          key: 'caps:privacy-mask.state.enabled.whenFalse',
          en: 'When the privacy mask of {device} is turned off',
        },
        icon: 'eye-off',
      },
      {
        kind: 'boolean',
        field: 'audioEnabled',
        label: { key: 'caps:privacy-mask.state.audioEnabled.label', en: 'Microphone' },
        whenTrue: {
          key: 'caps:privacy-mask.state.audioEnabled.whenTrue',
          en: 'When the microphone of {device} is turned on',
        },
        whenFalse: {
          key: 'caps:privacy-mask.state.audioEnabled.whenFalse',
          en: 'When the microphone of {device} is turned off',
        },
        icon: 'mic',
      },
    ],
  },
  'ptz': {
    scope: 'device',
    noun: { key: 'caps:ptz.noun', en: 'Pan / tilt / zoom' },
    actions: [
      {
        id: 'ptz.goHome',
        method: 'goHome',
        label: { key: 'caps:ptz.actions.ptz.goHome.label', en: 'PTZ go home' },
        phrase: {
          key: 'caps:ptz.actions.ptz.goHome.phrase',
          en: 'Send {device} to its home position',
        },
        icon: 'house',
      },
      {
        id: 'ptz.goToPreset',
        method: 'goToPreset',
        label: { key: 'caps:ptz.actions.ptz.goToPreset.label', en: 'PTZ go to preset' },
        phrase: { key: 'caps:ptz.actions.ptz.goToPreset.phrase', en: 'Move {device} to {presetId}' },
        icon: 'move',
        openArgs: [
          {
            key: 'presetId',
            label: { key: 'caps:ptz.actions.ptz.goToPreset.openArgs.presetId.label', en: 'Preset' },
            offer: {
              kind: 'dynamic',
              from: 'method',
              method: 'getPresets',
              valueKey: 'id',
              labelKey: 'name',
            },
          },
        ],
      },
      {
        id: 'ptz.savePreset',
        method: 'savePreset',
        label: { key: 'caps:ptz.actions.ptz.savePreset.label', en: 'Save PTZ preset here' },
        phrase: {
          key: 'caps:ptz.actions.ptz.savePreset.phrase',
          en: 'Save where {device} points now as preset {presetId} ({name})',
        },
        icon: 'bookmark-plus',
        openArgs: [
          {
            key: 'presetId',
            label: { key: 'caps:ptz.actions.ptz.savePreset.openArgs.presetId.label', en: 'Preset' },
            offer: {
              kind: 'dynamic',
              from: 'method',
              method: 'getPresets',
              valueKey: 'id',
              labelKey: 'name',
            },
          },
          {
            key: 'name',
            label: { key: 'caps:ptz.actions.ptz.savePreset.openArgs.name.label', en: 'Name' },
            offer: { kind: 'text' },
          },
        ],
      },
      {
        id: 'ptz.stop',
        method: 'stop',
        label: { key: 'caps:ptz.actions.ptz.stop.label', en: 'Stop moving' },
        phrase: { key: 'caps:ptz.actions.ptz.stop.phrase', en: 'Stop {device} moving' },
        icon: 'square',
      },
      {
        id: 'ptz.setHomePreset',
        method: 'setHomePreset',
        label: { key: 'caps:ptz.actions.ptz.setHomePreset.label', en: 'Set PTZ home preset' },
        phrase: {
          key: 'caps:ptz.actions.ptz.setHomePreset.phrase',
          en: 'Make {presetId} the home position of {device}',
        },
        icon: 'house',
        openArgs: [
          {
            key: 'presetId',
            label: {
              key: 'caps:ptz.actions.ptz.setHomePreset.openArgs.presetId.label',
              en: 'Preset',
            },
            offer: {
              kind: 'dynamic',
              from: 'method',
              method: 'getPresets',
              valueKey: 'id',
              labelKey: 'name',
            },
          },
        ],
      },
      {
        id: 'ptz.captureHomeHere',
        method: 'captureHomeHere',
        label: { key: 'caps:ptz.actions.ptz.captureHomeHere.label', en: 'Set PTZ home here' },
        phrase: {
          key: 'caps:ptz.actions.ptz.captureHomeHere.phrase',
          en: 'Make where {device} points now its home position',
        },
        icon: 'map-pin',
      },
      {
        id: 'ptz.setHomeReturn',
        method: 'setHomeReturn',
        label: { key: 'caps:ptz.actions.ptz.setHomeReturn.label', en: 'Set PTZ return home' },
        phrase: {
          key: 'caps:ptz.actions.ptz.setHomeReturn.phrase',
          en: 'Set {device} to return home when idle ({enabled}) after {seconds} s',
        },
        icon: 'undo-2',
        openArgs: [
          {
            key: 'enabled',
            label: {
              key: 'caps:ptz.actions.ptz.setHomeReturn.openArgs.enabled.label',
              en: 'Return home',
            },
            offer: { kind: 'boolean' },
          },
          {
            key: 'seconds',
            label: {
              key: 'caps:ptz.actions.ptz.setHomeReturn.openArgs.seconds.label',
              en: 'Idle seconds',
            },
            offer: { kind: 'number', min: 0, max: 3600, step: 1, unit: 's' },
          },
        ],
      },
      {
        id: 'ptz.autofocusOn',
        method: 'setAutofocus',
        label: { key: 'caps:ptz.actions.ptz.autofocusOn.label', en: 'Autofocus on' },
        phrase: {
          key: 'caps:ptz.actions.ptz.autofocusOn.phrase',
          en: 'Turn on autofocus on {device}',
        },
        icon: 'focus',
        args: { enabled: true },
      },
      {
        id: 'ptz.autofocusOff',
        method: 'setAutofocus',
        label: { key: 'caps:ptz.actions.ptz.autofocusOff.label', en: 'Autofocus off' },
        phrase: {
          key: 'caps:ptz.actions.ptz.autofocusOff.phrase',
          en: 'Turn off autofocus on {device}',
        },
        icon: 'focus',
        args: { enabled: false },
      },
    ],
    notOperatorFacing: {
      move: 'a relative nudge from the live-view joystick; a fixed place is a preset',
      continuousMove: 'joystick motion held until released — continuous, not a discrete step',
    },
  },
  'ptz-autotrack': {
    scope: 'device',
    noun: { key: 'caps:ptz-autotrack.noun', en: 'Autotracking' },
    actions: [
      {
        id: 'ptz.autotrackOn',
        method: 'setEnabled',
        label: { key: 'caps:ptz-autotrack.actions.ptz.autotrackOn.label', en: 'Autotrack on' },
        phrase: {
          key: 'caps:ptz-autotrack.actions.ptz.autotrackOn.phrase',
          en: 'Start autotracking on {device}',
        },
        icon: 'crosshair',
        args: { enabled: true },
      },
      {
        id: 'ptz.autotrackOff',
        method: 'setEnabled',
        label: { key: 'caps:ptz-autotrack.actions.ptz.autotrackOff.label', en: 'Autotrack off' },
        phrase: {
          key: 'caps:ptz-autotrack.actions.ptz.autotrackOff.phrase',
          en: 'Stop autotracking on {device}',
        },
        icon: 'crosshair',
        args: { enabled: false },
      },
    ],
    notOperatorFacing: {
      setSettings: 'tracking tuning (target type, delays) — set once on the camera’s PTZ page',
    },
    state: [
      {
        kind: 'boolean',
        field: 'enabled',
        label: { key: 'caps:ptz-autotrack.state.enabled.label', en: 'Autotracking' },
        whenTrue: {
          key: 'caps:ptz-autotrack.state.enabled.whenTrue',
          en: 'When autotracking is turned on for {device}',
        },
        whenFalse: {
          key: 'caps:ptz-autotrack.state.enabled.whenFalse',
          en: 'When autotracking is turned off for {device}',
        },
        icon: 'crosshair',
      },
    ],
    events: {
      onStatusChanged: {
        notOperatorFacing: 'the `enabled` state trigger phrases both edges of this change',
      },
    },
  },
  'reboot': {
    scope: 'device',
    noun: { key: 'caps:reboot.noun', en: 'Reboot' },
    actions: [
      {
        id: 'reboot.reboot',
        method: 'reboot',
        label: { key: 'caps:reboot.actions.reboot.reboot.label', en: 'Reboot device' },
        phrase: { key: 'caps:reboot.actions.reboot.reboot.phrase', en: 'Reboot {device}' },
        icon: 'refresh-cw',
      },
    ],
  },
  'resync': {
    scope: 'device',
    noun: { key: 'caps:resync.noun', en: 'Re-sync' },
    notOperatorFacing: {
      resync: 'device adoption — re-aligning a device with its source is an onboarding step, not an automation action',
      getForms: 'device adoption — the form of a device is an onboarding choice, not an automation action',
      setForm: 'device adoption — the form of a device is an onboarding choice, not an automation action',
    },
  },
  'device-state-refresh': {
    scope: 'device',
    noun: { key: 'caps:device-state-refresh.noun', en: 'State refresh' },
    notOperatorFacing: {
      refresh: 'the core schedules state refreshes itself; an operator never asks for one',
      resubscribe: 'the core schedules state refreshes itself; an operator never asks for one',
    },
  },
  'recording': { scope: 'device', noun: { key: 'caps:recording.noun', en: 'Recording' } },
  'recording-onboard': {
    scope: 'device',
    noun: { key: 'caps:recording-onboard.noun', en: 'On-camera recording' },
    actions: [
      {
        id: 'recordingOnboard.on',
        method: 'setSettings',
        label: {
          key: 'caps:recording-onboard.actions.recordingOnboard.on.label',
          en: 'On-camera recording on',
        },
        phrase: {
          key: 'caps:recording-onboard.actions.recordingOnboard.on.phrase',
          en: 'Turn on recording to the card of {device}',
        },
        icon: 'hard-drive',
        args: { settings: { enabled: true } },
      },
      {
        id: 'recordingOnboard.off',
        method: 'setSettings',
        label: {
          key: 'caps:recording-onboard.actions.recordingOnboard.off.label',
          en: 'On-camera recording off',
        },
        phrase: {
          key: 'caps:recording-onboard.actions.recordingOnboard.off.phrase',
          en: 'Turn off recording to the card of {device}',
        },
        icon: 'hard-drive',
        args: { settings: { enabled: false } },
      },
    ],
    state: [
      {
        kind: 'boolean',
        field: 'recordingToNowhere',
        label: {
          key: 'caps:recording-onboard.state.recordingToNowhere.label',
          en: 'Recording to nowhere',
        },
        whenTrue: {
          key: 'caps:recording-onboard.state.recordingToNowhere.whenTrue',
          en: 'When {device} is recording with no card to write to',
        },
        whenFalse: {
          key: 'caps:recording-onboard.state.recordingToNowhere.whenFalse',
          en: 'When {device} has a card to record to again',
        },
        icon: 'hard-drive',
      },
    ],
  },
  'recording-signal': {
    scope: 'device',
    noun: { key: 'caps:recording-signal.noun', en: 'Recording signal' },
    state: [
      {
        kind: 'boolean',
        field: 'active',
        label: { key: 'caps:recording-signal.state.active.label', en: 'Recording' },
        whenTrue: {
          key: 'caps:recording-signal.state.active.whenTrue',
          en: 'When {device} starts recording',
        },
        whenFalse: {
          key: 'caps:recording-signal.state.active.whenFalse',
          en: 'When {device} stops recording',
        },
        icon: 'circle-dot',
      },
    ],
  },
  'scene-monitor': {
    scope: 'device',
    noun: { key: 'caps:scene-monitor.noun', en: 'Scene watch' },
    actions: [
      {
        id: 'sceneMonitor.recheck',
        method: 'recheckNow',
        label: {
          key: 'caps:scene-monitor.actions.sceneMonitor.recheck.label',
          en: 'Re-check a scene',
        },
        phrase: {
          key: 'caps:scene-monitor.actions.sceneMonitor.recheck.phrase',
          en: 'Re-check {monitorId} on {device} now',
        },
        icon: 'scan-search',
        openArgs: [
          {
            key: 'monitorId',
            label: {
              key: 'caps:scene-monitor.actions.sceneMonitor.recheck.openArgs.monitorId.label',
              en: 'Scene',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              field: 'monitors',
              valueKey: 'id',
              labelKey: 'label',
            },
          },
        ],
      },
    ],
    extraEvents: [
      {
        category: EventCategory.EnrichmentSceneStateChanged,
        label: {
          key: 'caps:scene-monitor.extraEvents.enrichment.scene.state-changed.label',
          en: 'Scene changed',
        },
        phrase: {
          key: 'caps:scene-monitor.extraEvents.enrichment.scene.state-changed.phrase',
          en: 'When a watched scene on {device} changes',
        },
        icon: 'scan-search',
      },
    ],
  },
  'snapshot': { scope: 'device', noun: { key: 'caps:snapshot.noun', en: 'Snapshot' } },
  'stream-catalog': {
    scope: 'device',
    noun: { key: 'caps:stream-catalog.noun', en: 'Stream catalog' },
  },
  'stream-params': {
    scope: 'device',
    noun: { key: 'caps:stream-params.noun', en: 'Stream parameters' },
  },
  'stream-signals': {
    scope: 'device',
    noun: { key: 'caps:stream-signals.noun', en: 'Stream signals' },
  },
  'videoclips': { scope: 'device', noun: { key: 'caps:videoclips.noun', en: 'Video clips' } },
  'webrtc-session': {
    scope: 'device',
    noun: { key: 'caps:webrtc-session.noun', en: 'Live session' },
    notOperatorFacing: {
      createSession: 'live-stream session plumbing driven by a viewer, never a discrete step',
      handleOffer: 'live-stream session plumbing driven by a viewer, never a discrete step',
      handleAnswer: 'live-stream session plumbing driven by a viewer, never a discrete step',
      addIceCandidate: 'live-stream session plumbing driven by a viewer, never a discrete step',
      closeSession: 'live-stream session plumbing driven by a viewer, never a discrete step',
      applyDownlinkProbe: 'live-stream session plumbing driven by a viewer, never a discrete step',
    },
  },
  'zone-analytics': {
    scope: 'device',
    noun: { key: 'caps:zone-analytics.noun', en: 'Zone occupancy' },
    extraEvents: [
      {
        category: EventCategory.ZoneAnalyticsOccupancyChanged,
        label: {
          key: 'caps:zone-analytics.extraEvents.zone-analytics.occupancy-changed.label',
          en: 'Zone occupancy changed',
        },
        phrase: {
          key: 'caps:zone-analytics.extraEvents.zone-analytics.occupancy-changed.phrase',
          en: 'When someone enters or leaves a zone of {device}',
        },
        icon: 'square-dashed',
      },
    ],
  },
  'zone-rules': { scope: 'device', noun: { key: 'caps:zone-rules.noun', en: 'Zone rules' } },
  'zones': { scope: 'device', noun: { key: 'caps:zones.noun', en: 'Zones' } },
  'heat-pump-status': {
    scope: 'device',
    noun: { key: 'caps:heat-pump-status.noun', en: 'Heat pump' },
  },
  'heat-pump-control': {
    scope: 'device',
    noun: { key: 'caps:heat-pump-control.noun', en: 'Heat pump settings' },
    actions: [
      {
        id: 'heatPump.silent',
        method: 'setSilentMode',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.silent.label',
          en: 'Set silent mode',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.silent.phrase',
          en: 'Set silent mode of {device} to {mode}',
        },
        icon: 'volume-x',
        openArgs: [
          {
            key: 'mode',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.silent.openArgs.mode.label',
              en: 'Silent mode',
            },
            offer: {
              kind: 'enum',
              values: [
                {
                  value: 'off',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.silent.openArgs.mode.offer.values.off.label',
                    en: 'Off',
                  },
                },
                {
                  value: 'auto',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.silent.openArgs.mode.offer.values.auto.label',
                    en: 'Auto',
                  },
                },
                {
                  value: 'on',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.silent.openArgs.mode.offer.values.on.label',
                    en: 'On',
                  },
                },
              ],
            },
          },
        ],
      },
      {
        id: 'heatPump.away',
        method: 'setAwayMode',
        label: { key: 'caps:heat-pump-control.actions.heatPump.away.label', en: 'Set away mode' },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.away.phrase',
          en: 'Set away mode of {device} to {mode}',
        },
        icon: 'plane',
        openArgs: [
          {
            key: 'mode',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.away.openArgs.mode.label',
              en: 'Away mode',
            },
            offer: {
              kind: 'enum',
              values: [
                {
                  value: 'off',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.away.openArgs.mode.offer.values.off.label',
                    en: 'Off',
                  },
                },
                {
                  value: 'on',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.away.openArgs.mode.offer.values.on.label',
                    en: 'On',
                  },
                },
              ],
            },
          },
        ],
      },
      {
        id: 'heatPump.additionalHeater',
        method: 'setAdditionalHeaterMode',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.additionalHeater.label',
          en: 'Set additional heater',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.additionalHeater.phrase',
          en: 'Set the additional heater of {device} to {mode}',
        },
        icon: 'flame',
        openArgs: [
          {
            key: 'mode',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.additionalHeater.openArgs.mode.label',
              en: 'Additional heater',
            },
            offer: {
              kind: 'enum',
              values: [
                {
                  value: 'off',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.additionalHeater.openArgs.mode.offer.values.off.label',
                    en: 'Off',
                  },
                },
                {
                  value: 'manual',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.additionalHeater.openArgs.mode.offer.values.manual.label',
                    en: 'Manual',
                  },
                },
                {
                  value: 'auto',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.additionalHeater.openArgs.mode.offer.values.auto.label',
                    en: 'Auto',
                  },
                },
              ],
            },
          },
        ],
      },
      {
        id: 'heatPump.holiday',
        method: 'setHolidayMode',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.holiday.label',
          en: 'Set holiday mode',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.holiday.phrase',
          en: 'Set holiday mode of {device} to {mode}',
        },
        icon: 'tree-palm',
        openArgs: [
          {
            key: 'mode',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.holiday.openArgs.mode.label',
              en: 'Holiday programme',
            },
            offer: {
              kind: 'enum',
              values: [
                {
                  value: 'off',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.holiday.openArgs.mode.offer.values.off.label',
                    en: 'Off',
                  },
                },
                {
                  value: 'hm1',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.holiday.openArgs.mode.offer.values.hm1.label',
                    en: 'Programme 1',
                  },
                },
                {
                  value: 'hm2',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.holiday.openArgs.mode.offer.values.hm2.label',
                    en: 'Programme 2',
                  },
                },
                {
                  value: 'hm3',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.holiday.openArgs.mode.offer.values.hm3.label',
                    en: 'Programme 3',
                  },
                },
                {
                  value: 'hm4',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.holiday.openArgs.mode.offer.values.hm4.label',
                    en: 'Programme 4',
                  },
                },
                {
                  value: 'hm5',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.holiday.openArgs.mode.offer.values.hm5.label',
                    en: 'Programme 5',
                  },
                },
                {
                  value: 'hm6',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.holiday.openArgs.mode.offer.values.hm6.label',
                    en: 'Programme 6',
                  },
                },
                {
                  value: 'hm7',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.holiday.openArgs.mode.offer.values.hm7.label',
                    en: 'Programme 7',
                  },
                },
                {
                  value: 'hm8',
                  label: {
                    key: 'caps:heat-pump-control.actions.heatPump.holiday.openArgs.mode.offer.values.hm8.label',
                    en: 'Programme 8',
                  },
                },
              ],
            },
          },
        ],
      },
      {
        id: 'heatPump.circuitOperationMode',
        method: 'setCircuitOperationMode',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitOperationMode.label',
          en: 'Set circuit operation mode',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitOperationMode.phrase',
          en: 'Set {circuitId} of {device} to {mode}',
        },
        icon: 'thermometer',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitOperationMode.openArgs.circuitId.label',
              en: 'Circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'heating' },
            },
          },
          {
            key: 'mode',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitOperationMode.openArgs.mode.label',
              en: 'Mode',
            },
            offer: { kind: 'text' },
          },
        ],
      },
      {
        id: 'heatPump.circuitHeatCoolMode',
        method: 'setCircuitHeatCoolMode',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitHeatCoolMode.label',
          en: 'Set circuit heat / cool',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitHeatCoolMode.phrase',
          en: 'Set {circuitId} of {device} to {mode}',
        },
        icon: 'sun-snow',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitHeatCoolMode.openArgs.circuitId.label',
              en: 'Circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'heating' },
            },
          },
          {
            key: 'mode',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitHeatCoolMode.openArgs.mode.label',
              en: 'Mode',
            },
            offer: { kind: 'text' },
          },
        ],
      },
      {
        id: 'heatPump.circuitSummerWinter',
        method: 'setCircuitSummerWinter',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitSummerWinter.label',
          en: 'Set circuit summer / winter',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitSummerWinter.phrase',
          en: 'Set {circuitId} of {device} to {mode}',
        },
        icon: 'sun',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitSummerWinter.openArgs.circuitId.label',
              en: 'Circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'heating' },
            },
          },
          {
            key: 'mode',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitSummerWinter.openArgs.mode.label',
              en: 'Mode',
            },
            offer: { kind: 'text' },
          },
        ],
      },
      {
        id: 'heatPump.circuitComfortSetpoint',
        method: 'setCircuitComfortSetpoint',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitComfortSetpoint.label',
          en: 'Set comfort temperature',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitComfortSetpoint.phrase',
          en: 'Set the comfort temperature of {circuitId} on {device} to {temp}',
        },
        icon: 'thermometer-sun',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitComfortSetpoint.openArgs.circuitId.label',
              en: 'Circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'heating' },
            },
          },
          {
            key: 'temp',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitComfortSetpoint.openArgs.temp.label',
              en: 'Temperature',
            },
            offer: { kind: 'number', step: 0.5, unit: '°C' },
          },
        ],
      },
      {
        id: 'heatPump.circuitEcoSetpoint',
        method: 'setCircuitEcoSetpoint',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitEcoSetpoint.label',
          en: 'Set eco temperature',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitEcoSetpoint.phrase',
          en: 'Set the eco temperature of {circuitId} on {device} to {temp}',
        },
        icon: 'leaf',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitEcoSetpoint.openArgs.circuitId.label',
              en: 'Circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'heating' },
            },
          },
          {
            key: 'temp',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitEcoSetpoint.openArgs.temp.label',
              en: 'Temperature',
            },
            offer: { kind: 'number', step: 0.5, unit: '°C' },
          },
        ],
      },
      {
        id: 'heatPump.circuitMaxFlowTemp',
        method: 'setCircuitMaxFlowTemp',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitMaxFlowTemp.label',
          en: 'Set maximum flow temperature',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitMaxFlowTemp.phrase',
          en: 'Set the maximum flow temperature of {circuitId} on {device} to {temp}',
        },
        icon: 'flame',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitMaxFlowTemp.openArgs.circuitId.label',
              en: 'Circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'heating' },
            },
          },
          {
            key: 'temp',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitMaxFlowTemp.openArgs.temp.label',
              en: 'Temperature',
            },
            offer: { kind: 'number', step: 0.5, unit: '°C' },
          },
        ],
      },
      {
        id: 'heatPump.dhwOperationMode',
        method: 'setDhwOperationMode',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.dhwOperationMode.label',
          en: 'Set hot water mode',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.dhwOperationMode.phrase',
          en: 'Set hot water {circuitId} of {device} to {mode}',
        },
        icon: 'shower-head',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.dhwOperationMode.openArgs.circuitId.label',
              en: 'Hot water circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'dhw' },
            },
          },
          {
            key: 'mode',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.dhwOperationMode.openArgs.mode.label',
              en: 'Mode',
            },
            offer: { kind: 'text' },
          },
        ],
      },
      {
        id: 'heatPump.dhwTemperatureLevel',
        method: 'setDhwTemperatureLevel',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.dhwTemperatureLevel.label',
          en: 'Set hot water level',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.dhwTemperatureLevel.phrase',
          en: 'Set hot water {circuitId} of {device} to level {level}',
        },
        icon: 'droplet',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.dhwTemperatureLevel.openArgs.circuitId.label',
              en: 'Hot water circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'dhw' },
            },
          },
          {
            key: 'level',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.dhwTemperatureLevel.openArgs.level.label',
              en: 'Level',
            },
            offer: { kind: 'text' },
          },
        ],
      },
      {
        id: 'heatPump.dhwChargeDuration',
        method: 'setDhwChargeDuration',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.dhwChargeDuration.label',
          en: 'Set hot water charge duration',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.dhwChargeDuration.phrase',
          en: 'Set the charge of hot water {circuitId} on {device} to {minutes} min',
        },
        icon: 'timer',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.dhwChargeDuration.openArgs.circuitId.label',
              en: 'Hot water circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'dhw' },
            },
          },
          {
            key: 'minutes',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.dhwChargeDuration.openArgs.minutes.label',
              en: 'Minutes',
            },
            offer: { kind: 'number', min: 1, step: 1, unit: 'min' },
          },
        ],
      },
      {
        id: 'heatPump.extraHotWater',
        method: 'startExtraHotWater',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.extraHotWater.label',
          en: 'Start extra hot water',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.extraHotWater.phrase',
          en: 'Start an extra hot water charge of {circuitId} on {device}',
        },
        icon: 'droplets',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.extraHotWater.openArgs.circuitId.label',
              en: 'Hot water circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'dhw' },
            },
          },
        ],
      },
      {
        id: 'heatPump.circuitControlType',
        method: 'setCircuitControlType',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitControlType.label',
          en: 'Set circuit control type',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitControlType.phrase',
          en: 'Set the control type of {circuitId} on {device} to {controlType}',
        },
        icon: 'sliders-horizontal',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitControlType.openArgs.circuitId.label',
              en: 'Circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'heating' },
            },
          },
          {
            key: 'controlType',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitControlType.openArgs.controlType.label',
              en: 'Control type',
            },
            offer: { kind: 'text' },
          },
        ],
      },
      {
        id: 'heatPump.circuitTargetTemp',
        method: 'setCircuitTargetTemp',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitTargetTemp.label',
          en: 'Set circuit target temperature',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.circuitTargetTemp.phrase',
          en: 'Set the target temperature of {circuitId} on {device} to {temp}',
        },
        icon: 'thermometer',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitTargetTemp.openArgs.circuitId.label',
              en: 'Circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'heating' },
            },
          },
          {
            key: 'temp',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.circuitTargetTemp.openArgs.temp.label',
              en: 'Temperature',
            },
            offer: { kind: 'number', step: 0.5, unit: '°C' },
          },
        ],
      },
      {
        id: 'heatPump.dhwLevelTemp',
        method: 'setDhwLevelTemp',
        label: {
          key: 'caps:heat-pump-control.actions.heatPump.dhwLevelTemp.label',
          en: 'Set hot water level temperature',
        },
        phrase: {
          key: 'caps:heat-pump-control.actions.heatPump.dhwLevelTemp.phrase',
          en: 'Set level {level} of hot water {circuitId} on {device} to {temp}',
        },
        icon: 'thermometer-sun',
        openArgs: [
          {
            key: 'circuitId',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.dhwLevelTemp.openArgs.circuitId.label',
              en: 'Hot water circuit',
            },
            offer: {
              kind: 'dynamic',
              from: 'status',
              cap: 'heat-pump-status',
              field: 'circuits',
              valueKey: 'id',
              labelKey: 'label',
              where: { key: 'kind', equals: 'dhw' },
            },
          },
          {
            key: 'level',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.dhwLevelTemp.openArgs.level.label',
              en: 'Level',
            },
            offer: { kind: 'text' },
          },
          {
            key: 'temp',
            label: {
              key: 'caps:heat-pump-control.actions.heatPump.dhwLevelTemp.openArgs.temp.label',
              en: 'Temperature',
            },
            offer: { kind: 'number', step: 0.5, unit: '°C' },
          },
        ],
      },
    ],
  },
  'energy-system': {
    scope: 'device',
    noun: { key: 'caps:energy-system.noun', en: 'Energy system' },
  },
  'air-quality-sensor': {
    scope: 'device',
    noun: { key: 'caps:air-quality-sensor.noun', en: 'Air quality' },
    state: [
      {
        kind: 'numeric',
        field: 'co2',
        quantity: { key: 'caps:air-quality-sensor.state.co2.quantity', en: 'the CO₂' },
        label: { key: 'caps:air-quality-sensor.state.co2.label', en: 'CO₂' },
        unit: 'ppm',
        icon: 'wind',
      },
      {
        kind: 'numeric',
        field: 'voc',
        quantity: { key: 'caps:air-quality-sensor.state.voc.quantity', en: 'the VOC level' },
        label: { key: 'caps:air-quality-sensor.state.voc.label', en: 'VOC' },
        unit: 'ppb',
        icon: 'wind',
      },
      {
        kind: 'numeric',
        field: 'pm25',
        quantity: { key: 'caps:air-quality-sensor.state.pm25.quantity', en: 'the PM2.5' },
        label: { key: 'caps:air-quality-sensor.state.pm25.label', en: 'PM2.5' },
        unit: 'µg/m³',
        icon: 'cloud-fog',
      },
      {
        kind: 'numeric',
        field: 'pm10',
        quantity: { key: 'caps:air-quality-sensor.state.pm10.quantity', en: 'the PM10' },
        label: { key: 'caps:air-quality-sensor.state.pm10.label', en: 'PM10' },
        unit: 'µg/m³',
        icon: 'cloud-fog',
      },
      {
        kind: 'numeric',
        field: 'aqi',
        quantity: { key: 'caps:air-quality-sensor.state.aqi.quantity', en: 'the air quality index' },
        label: { key: 'caps:air-quality-sensor.state.aqi.label', en: 'AQI' },
        icon: 'wind',
      },
    ],
  },
  'ambient-light-sensor': {
    scope: 'device',
    noun: { key: 'caps:ambient-light-sensor.noun', en: 'Light level' },
    state: [
      {
        kind: 'numeric',
        field: 'illuminance',
        quantity: {
          key: 'caps:ambient-light-sensor.state.illuminance.quantity',
          en: 'the light level',
        },
        label: { key: 'caps:ambient-light-sensor.state.illuminance.label', en: 'Illuminance' },
        unit: 'lx',
        icon: 'sun',
      },
    ],
  },
  'binary': {
    scope: 'device',
    noun: { key: 'caps:binary.noun', en: 'Binary sensor' },
    state: [
      {
        kind: 'boolean',
        field: 'on',
        label: { key: 'caps:binary.state.on.label', en: 'On' },
        whenTrue: { key: 'caps:binary.state.on.whenTrue', en: 'When {device} turns active' },
        whenFalse: { key: 'caps:binary.state.on.whenFalse', en: 'When {device} turns inactive' },
        icon: 'toggle-right',
      },
    ],
    overrides: {
      byRole: {
        [DeviceRole.MotionSensor]: {
          state: {
            on: {
              label: {
                key: 'caps:binary.overrides.byRole.motion-sensor.state.on.label',
                en: 'Motion',
              },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.motion-sensor.state.on.whenTrue',
                en: 'When {device} detects motion',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.motion-sensor.state.on.whenFalse',
                en: 'When motion clears on {device}',
              },
              icon: 'activity',
            },
          },
        },
        [DeviceRole.ContactSensor]: {
          state: {
            on: {
              label: {
                key: 'caps:binary.overrides.byRole.contact-sensor.state.on.label',
                en: 'Open',
              },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.contact-sensor.state.on.whenTrue',
                en: 'When {device} opens',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.contact-sensor.state.on.whenFalse',
                en: 'When {device} closes',
              },
              icon: 'door-open',
            },
          },
        },
        [DeviceRole.LeakSensor]: {
          state: {
            on: {
              label: { key: 'caps:binary.overrides.byRole.leak-sensor.state.on.label', en: 'Leak' },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.leak-sensor.state.on.whenTrue',
                en: 'When {device} detects a leak',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.leak-sensor.state.on.whenFalse',
                en: 'When {device} is dry again',
              },
              icon: 'droplets',
            },
          },
        },
        [DeviceRole.SmokeSensor]: {
          state: {
            on: {
              label: {
                key: 'caps:binary.overrides.byRole.smoke-sensor.state.on.label',
                en: 'Smoke',
              },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.smoke-sensor.state.on.whenTrue',
                en: 'When {device} detects smoke',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.smoke-sensor.state.on.whenFalse',
                en: 'When smoke clears on {device}',
              },
              icon: 'alarm-smoke',
            },
          },
        },
        [DeviceRole.COSensor]: {
          state: {
            on: {
              label: {
                key: 'caps:binary.overrides.byRole.co-sensor.state.on.label',
                en: 'Carbon monoxide',
              },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.co-sensor.state.on.whenTrue',
                en: 'When {device} detects carbon monoxide',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.co-sensor.state.on.whenFalse',
                en: 'When the carbon monoxide clears on {device}',
              },
              icon: 'cloud-alert',
            },
          },
        },
        [DeviceRole.GasSensor]: {
          state: {
            on: {
              label: { key: 'caps:binary.overrides.byRole.gas-sensor.state.on.label', en: 'Gas' },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.gas-sensor.state.on.whenTrue',
                en: 'When {device} detects gas',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.gas-sensor.state.on.whenFalse',
                en: 'When the gas clears on {device}',
              },
              icon: 'flame',
            },
          },
        },
        [DeviceRole.TamperSensor]: {
          state: {
            on: {
              label: {
                key: 'caps:binary.overrides.byRole.tamper-sensor.state.on.label',
                en: 'Tampered',
              },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.tamper-sensor.state.on.whenTrue',
                en: 'When {device} is tampered with',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.tamper-sensor.state.on.whenFalse',
                en: 'When the tamper alert on {device} clears',
              },
              icon: 'shield-alert',
            },
          },
        },
        [DeviceRole.VibrationSensor]: {
          state: {
            on: {
              label: {
                key: 'caps:binary.overrides.byRole.vibration-sensor.state.on.label',
                en: 'Vibration',
              },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.vibration-sensor.state.on.whenTrue',
                en: 'When {device} vibrates',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.vibration-sensor.state.on.whenFalse',
                en: 'When {device} is still again',
              },
              icon: 'vibrate',
            },
          },
        },
        [DeviceRole.ConnectivitySensor]: {
          state: {
            on: {
              label: {
                key: 'caps:binary.overrides.byRole.connectivity-sensor.state.on.label',
                en: 'Connected',
              },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.connectivity-sensor.state.on.whenTrue',
                en: 'When {device} connects',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.connectivity-sensor.state.on.whenFalse',
                en: 'When {device} disconnects',
              },
              icon: 'wifi',
            },
          },
        },
        [DeviceRole.SoundSensor]: {
          state: {
            on: {
              label: {
                key: 'caps:binary.overrides.byRole.sound-sensor.state.on.label',
                en: 'Sound',
              },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.sound-sensor.state.on.whenTrue',
                en: 'When {device} hears a sound',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.sound-sensor.state.on.whenFalse',
                en: 'When {device} is quiet again',
              },
              icon: 'ear',
            },
          },
        },
        [DeviceRole.BatterySensor]: {
          state: {
            on: {
              label: {
                key: 'caps:binary.overrides.byRole.battery-sensor.state.on.label',
                en: 'Battery low',
              },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.battery-sensor.state.on.whenTrue',
                en: 'When the battery of {device} runs low',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.battery-sensor.state.on.whenFalse',
                en: 'When the battery of {device} is fine again',
              },
              icon: 'battery-low',
            },
          },
        },
        [DeviceRole.BinaryHelper]: {
          state: {
            on: {
              label: { key: 'caps:binary.overrides.byRole.binary-helper.state.on.label', en: 'On' },
              whenTrue: {
                key: 'caps:binary.overrides.byRole.binary-helper.state.on.whenTrue',
                en: 'When {device} turns on',
              },
              whenFalse: {
                key: 'caps:binary.overrides.byRole.binary-helper.state.on.whenFalse',
                en: 'When {device} turns off',
              },
              icon: 'toggle-right',
            },
          },
        },
      },
    },
  },
  'carbon-monoxide': {
    scope: 'device',
    noun: { key: 'caps:carbon-monoxide.noun', en: 'Carbon monoxide' },
    state: [
      {
        kind: 'boolean',
        field: 'detected',
        label: { key: 'caps:carbon-monoxide.state.detected.label', en: 'Detected' },
        whenTrue: {
          key: 'caps:carbon-monoxide.state.detected.whenTrue',
          en: 'When {device} detects carbon monoxide',
        },
        whenFalse: {
          key: 'caps:carbon-monoxide.state.detected.whenFalse',
          en: 'When the carbon monoxide clears on {device}',
        },
        icon: 'cloud-alert',
      },
    ],
  },
  'connectivity': {
    scope: 'device',
    noun: { key: 'caps:connectivity.noun', en: 'Connectivity' },
    state: [
      {
        kind: 'boolean',
        field: 'connected',
        label: { key: 'caps:connectivity.state.connected.label', en: 'Connected' },
        whenTrue: {
          key: 'caps:connectivity.state.connected.whenTrue',
          en: 'When {device} connects',
        },
        whenFalse: {
          key: 'caps:connectivity.state.connected.whenFalse',
          en: 'When {device} disconnects',
        },
        icon: 'wifi',
      },
    ],
  },
  'contact': {
    scope: 'device',
    noun: { key: 'caps:contact.noun', en: 'Contact' },
    state: [
      {
        kind: 'boolean',
        field: 'entryOpen',
        label: { key: 'caps:contact.state.entryOpen.label', en: 'Open' },
        whenTrue: { key: 'caps:contact.state.entryOpen.whenTrue', en: 'When {device} opens' },
        whenFalse: { key: 'caps:contact.state.entryOpen.whenFalse', en: 'When {device} closes' },
        icon: 'door-open',
      },
    ],
  },
  'enum-sensor': {
    scope: 'device',
    noun: { key: 'caps:enum-sensor.noun', en: 'State sensor' },
    state: [
      {
        kind: 'value',
        field: 'value',
        label: { key: 'caps:enum-sensor.state.value.label', en: 'State' },
        icon: 'list',
      },
    ],
  },
  'flood': {
    scope: 'device',
    noun: { key: 'caps:flood.noun', en: 'Leak sensor' },
    state: [
      {
        kind: 'boolean',
        field: 'flooded',
        label: { key: 'caps:flood.state.flooded.label', en: 'Leak' },
        whenTrue: { key: 'caps:flood.state.flooded.whenTrue', en: 'When {device} detects a leak' },
        whenFalse: { key: 'caps:flood.state.flooded.whenFalse', en: 'When {device} is dry again' },
        icon: 'droplets',
      },
    ],
  },
  'gas': {
    scope: 'device',
    noun: { key: 'caps:gas.noun', en: 'Gas sensor' },
    state: [
      {
        kind: 'boolean',
        field: 'detected',
        label: { key: 'caps:gas.state.detected.label', en: 'Detected' },
        whenTrue: { key: 'caps:gas.state.detected.whenTrue', en: 'When {device} detects gas' },
        whenFalse: {
          key: 'caps:gas.state.detected.whenFalse',
          en: 'When the gas clears on {device}',
        },
        icon: 'flame',
      },
    ],
  },
  'group-active': { scope: 'device', noun: { key: 'caps:group-active.noun', en: 'Group state' } },
  'group-commands': {
    scope: 'device',
    noun: { key: 'caps:group-commands.noun', en: 'Group command' },
  },
  'group-status': {
    scope: 'device',
    noun: { key: 'caps:group-status.noun', en: 'Group' },
    state: [
      {
        kind: 'numeric',
        field: 'included',
        quantity: { key: 'caps:group-status.state.included.quantity', en: 'the members reporting' },
        label: { key: 'caps:group-status.state.included.label', en: 'Reporting' },
        icon: 'users',
      },
      {
        kind: 'numeric',
        field: 'excluded',
        quantity: { key: 'caps:group-status.state.excluded.quantity', en: 'the members left out' },
        label: { key: 'caps:group-status.state.excluded.label', en: 'Excluded' },
        icon: 'users',
      },
      {
        kind: 'numeric',
        field: 'total',
        quantity: { key: 'caps:group-status.state.total.quantity', en: 'the member count' },
        label: { key: 'caps:group-status.state.total.label', en: 'Members' },
        icon: 'sigma',
      },
    ],
  },
  'humidity-sensor': {
    scope: 'device',
    noun: { key: 'caps:humidity-sensor.noun', en: 'Humidity' },
    state: [
      {
        kind: 'numeric',
        field: 'humidity',
        quantity: { key: 'caps:humidity-sensor.state.humidity.quantity', en: 'the humidity' },
        label: { key: 'caps:humidity-sensor.state.humidity.label', en: 'Humidity' },
        unit: '%',
        icon: 'droplets',
      },
    ],
  },
  'motion': {
    scope: 'device',
    noun: { key: 'caps:motion.noun', en: 'Motion' },
    state: [
      {
        kind: 'boolean',
        field: 'detected',
        label: { key: 'caps:motion.state.detected.label', en: 'Motion' },
        whenTrue: { key: 'caps:motion.state.detected.whenTrue', en: 'When {device} detects motion' },
        whenFalse: {
          key: 'caps:motion.state.detected.whenFalse',
          en: 'When motion clears on {device}',
        },
        icon: 'activity',
      },
    ],
    events: {
      onMotionChanged: {
        notOperatorFacing: 'the `detected` state trigger phrases both edges, from the mirror that survives a dropped event (D49)',
      },
    },
  },
  'meter': {
    scope: 'device',
    noun: { key: 'caps:meter.noun', en: 'Meter' },
    state: [
      {
        kind: 'numeric',
        field: 'value',
        quantity: { key: 'caps:meter.state.value.quantity', en: 'the total' },
        label: { key: 'caps:meter.state.value.label', en: 'Total' },
        icon: 'gauge',
      },
    ],
  },
  'numeric-sensor': {
    scope: 'device',
    noun: { key: 'caps:numeric-sensor.noun', en: 'Sensor' },
    state: [
      {
        kind: 'numeric',
        field: 'value',
        quantity: { key: 'caps:numeric-sensor.state.value.quantity', en: 'the reading' },
        label: { key: 'caps:numeric-sensor.state.value.label', en: 'Reading' },
        icon: 'gauge',
      },
    ],
  },
  'power-meter': {
    scope: 'device',
    noun: { key: 'caps:power-meter.noun', en: 'Power meter' },
    state: [
      {
        kind: 'numeric',
        field: 'power',
        quantity: { key: 'caps:power-meter.state.power.quantity', en: 'the power draw' },
        label: { key: 'caps:power-meter.state.power.label', en: 'Power' },
        unit: 'W',
        icon: 'zap',
      },
      {
        kind: 'numeric',
        field: 'energy',
        quantity: { key: 'caps:power-meter.state.energy.quantity', en: 'the energy used' },
        label: { key: 'caps:power-meter.state.energy.label', en: 'Energy' },
        unit: 'kWh',
        icon: 'zap',
      },
      {
        kind: 'numeric',
        field: 'voltage',
        quantity: { key: 'caps:power-meter.state.voltage.quantity', en: 'the voltage' },
        label: { key: 'caps:power-meter.state.voltage.label', en: 'Voltage' },
        unit: 'V',
        icon: 'zap',
      },
      {
        kind: 'numeric',
        field: 'current',
        quantity: { key: 'caps:power-meter.state.current.quantity', en: 'the current' },
        label: { key: 'caps:power-meter.state.current.label', en: 'Current' },
        unit: 'A',
        icon: 'zap',
      },
    ],
  },
  'presence': {
    scope: 'device',
    noun: { key: 'caps:presence.noun', en: 'Presence' },
    state: [
      {
        kind: 'value',
        field: 'state',
        label: { key: 'caps:presence.state.state.label', en: 'Where' },
        phrase: { key: 'caps:presence.state.state.phrase', en: 'When {device} is at {value}' },
        icon: 'map-pin',
      },
    ],
  },
  'pressure-sensor': {
    scope: 'device',
    noun: { key: 'caps:pressure-sensor.noun', en: 'Pressure' },
    state: [
      {
        kind: 'numeric',
        field: 'pressure',
        quantity: { key: 'caps:pressure-sensor.state.pressure.quantity', en: 'the pressure' },
        label: { key: 'caps:pressure-sensor.state.pressure.label', en: 'Pressure' },
        unit: 'hPa',
        icon: 'gauge',
      },
    ],
  },
  'smoke': {
    scope: 'device',
    noun: { key: 'caps:smoke.noun', en: 'Smoke detector' },
    state: [
      {
        kind: 'boolean',
        field: 'detected',
        label: { key: 'caps:smoke.state.detected.label', en: 'Detected' },
        whenTrue: { key: 'caps:smoke.state.detected.whenTrue', en: 'When {device} detects smoke' },
        whenFalse: {
          key: 'caps:smoke.state.detected.whenFalse',
          en: 'When smoke clears on {device}',
        },
        icon: 'alarm-smoke',
      },
    ],
  },
  'tamper': {
    scope: 'device',
    noun: { key: 'caps:tamper.noun', en: 'Tamper' },
    state: [
      {
        kind: 'boolean',
        field: 'tampered',
        label: { key: 'caps:tamper.state.tampered.label', en: 'Tampered' },
        whenTrue: {
          key: 'caps:tamper.state.tampered.whenTrue',
          en: 'When {device} is tampered with',
        },
        whenFalse: {
          key: 'caps:tamper.state.tampered.whenFalse',
          en: 'When the tamper alert on {device} clears',
        },
        icon: 'shield-alert',
      },
    ],
  },
  'temperature-sensor': {
    scope: 'device',
    noun: { key: 'caps:temperature-sensor.noun', en: 'Temperature' },
    state: [
      {
        kind: 'numeric',
        field: 'temperature',
        quantity: {
          key: 'caps:temperature-sensor.state.temperature.quantity',
          en: 'the temperature',
        },
        label: { key: 'caps:temperature-sensor.state.temperature.label', en: 'Temperature' },
        unit: '°C',
        icon: 'thermometer',
      },
    ],
  },
  'vibration': {
    scope: 'device',
    noun: { key: 'caps:vibration.noun', en: 'Vibration' },
    state: [
      {
        kind: 'boolean',
        field: 'detected',
        label: { key: 'caps:vibration.state.detected.label', en: 'Vibration' },
        whenTrue: { key: 'caps:vibration.state.detected.whenTrue', en: 'When {device} vibrates' },
        whenFalse: {
          key: 'caps:vibration.state.detected.whenFalse',
          en: 'When {device} is still again',
        },
        icon: 'vibrate',
      },
    ],
  },
  'weather': {
    scope: 'device',
    noun: { key: 'caps:weather.noun', en: 'Weather' },
    state: [
      {
        kind: 'value',
        field: 'condition',
        label: { key: 'caps:weather.state.condition.label', en: 'Conditions' },
        phrase: {
          key: 'caps:weather.state.condition.phrase',
          en: 'When the weather at {device} turns {value}',
        },
        icon: 'cloud-sun',
      },
      {
        kind: 'numeric',
        field: 'temperature',
        quantity: { key: 'caps:weather.state.temperature.quantity', en: 'the outdoor temperature' },
        label: { key: 'caps:weather.state.temperature.label', en: 'Temperature' },
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'humidity',
        quantity: { key: 'caps:weather.state.humidity.quantity', en: 'the outdoor humidity' },
        label: { key: 'caps:weather.state.humidity.label', en: 'Humidity' },
        unit: '%',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'windSpeed',
        quantity: { key: 'caps:weather.state.windSpeed.quantity', en: 'the wind speed' },
        label: { key: 'caps:weather.state.windSpeed.label', en: 'Wind' },
        unit: 'm/s',
        icon: 'wind',
      },
      {
        kind: 'numeric',
        field: 'pressure',
        quantity: { key: 'caps:weather.state.pressure.quantity', en: 'the air pressure' },
        label: { key: 'caps:weather.state.pressure.label', en: 'Pressure' },
        unit: 'hPa',
        icon: 'gauge',
      },
    ],
  },
  'weather-station': {
    scope: 'device',
    noun: { key: 'caps:weather-station.noun', en: 'Weather station' },
    state: [
      {
        kind: 'numeric',
        field: 'temperature',
        quantity: {
          key: 'caps:weather-station.state.temperature.quantity',
          en: 'the outdoor temperature',
        },
        label: { key: 'caps:weather-station.state.temperature.label', en: 'Temperature' },
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'humidity',
        quantity: {
          key: 'caps:weather-station.state.humidity.quantity',
          en: 'the outdoor humidity',
        },
        label: { key: 'caps:weather-station.state.humidity.label', en: 'Humidity' },
        unit: '%',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'pressure',
        quantity: { key: 'caps:weather-station.state.pressure.quantity', en: 'the air pressure' },
        label: { key: 'caps:weather-station.state.pressure.label', en: 'Pressure' },
        unit: 'hPa',
        icon: 'gauge',
      },
      {
        kind: 'numeric',
        field: 'windSpeed',
        quantity: { key: 'caps:weather-station.state.windSpeed.quantity', en: 'the wind speed' },
        label: { key: 'caps:weather-station.state.windSpeed.label', en: 'Wind' },
        unit: 'm/s',
        icon: 'wind',
      },
      {
        kind: 'numeric',
        field: 'windGust',
        quantity: { key: 'caps:weather-station.state.windGust.quantity', en: 'the wind gust' },
        label: { key: 'caps:weather-station.state.windGust.label', en: 'Gust' },
        unit: 'm/s',
        icon: 'wind',
      },
      {
        kind: 'numeric',
        field: 'windBearing',
        quantity: { key: 'caps:weather-station.state.windBearing.quantity', en: 'the wind bearing' },
        label: { key: 'caps:weather-station.state.windBearing.label', en: 'Wind bearing' },
        unit: '°',
        icon: 'wind',
      },
      {
        kind: 'numeric',
        field: 'rainRate',
        quantity: { key: 'caps:weather-station.state.rainRate.quantity', en: 'the rain rate' },
        label: { key: 'caps:weather-station.state.rainRate.label', en: 'Rain rate' },
        unit: 'mm/h',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'rainDaily',
        quantity: { key: 'caps:weather-station.state.rainDaily.quantity', en: 'the rain today' },
        label: { key: 'caps:weather-station.state.rainDaily.label', en: 'Rain today' },
        unit: 'mm',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'rainEvent',
        quantity: {
          key: 'caps:weather-station.state.rainEvent.quantity',
          en: 'the rain this event',
        },
        label: { key: 'caps:weather-station.state.rainEvent.label', en: 'Rain event' },
        unit: 'mm',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'uv',
        quantity: { key: 'caps:weather-station.state.uv.quantity', en: 'the UV index' },
        label: { key: 'caps:weather-station.state.uv.label', en: 'UV' },
        unit: '',
        icon: 'cloud-sun',
      },
      {
        kind: 'numeric',
        field: 'solarRadiation',
        quantity: {
          key: 'caps:weather-station.state.solarRadiation.quantity',
          en: 'the solar radiation',
        },
        label: { key: 'caps:weather-station.state.solarRadiation.label', en: 'Solar' },
        unit: 'W/m²',
        icon: 'cloud-sun',
      },
      {
        kind: 'numeric',
        field: 'dewPoint',
        quantity: { key: 'caps:weather-station.state.dewPoint.quantity', en: 'the dew point' },
        label: { key: 'caps:weather-station.state.dewPoint.label', en: 'Dew point' },
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'feelsLike',
        quantity: {
          key: 'caps:weather-station.state.feelsLike.quantity',
          en: 'the feels-like temperature',
        },
        label: { key: 'caps:weather-station.state.feelsLike.label', en: 'Feels like' },
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'vpd',
        quantity: {
          key: 'caps:weather-station.state.vpd.quantity',
          en: 'the vapour-pressure deficit',
        },
        label: { key: 'caps:weather-station.state.vpd.label', en: 'VPD' },
        unit: 'kPa',
        icon: 'gauge',
      },
      {
        kind: 'numeric',
        field: 'windGustMax',
        quantity: {
          key: 'caps:weather-station.state.windGustMax.quantity',
          en: 'the highest gust today',
        },
        label: { key: 'caps:weather-station.state.windGustMax.label', en: 'Max gust' },
        unit: 'm/s',
        icon: 'wind',
      },
      {
        kind: 'numeric',
        field: 'windBearingAvg',
        quantity: {
          key: 'caps:weather-station.state.windBearingAvg.quantity',
          en: 'the average wind bearing',
        },
        label: { key: 'caps:weather-station.state.windBearingAvg.label', en: 'Avg bearing' },
        unit: '°',
        icon: 'wind',
      },
      {
        kind: 'numeric',
        field: 'rain24h',
        quantity: {
          key: 'caps:weather-station.state.rain24h.quantity',
          en: 'the rain in the last 24 hours',
        },
        label: { key: 'caps:weather-station.state.rain24h.label', en: 'Rain 24 h' },
        unit: 'mm',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'rainWeekly',
        quantity: {
          key: 'caps:weather-station.state.rainWeekly.quantity',
          en: 'the rain this week',
        },
        label: { key: 'caps:weather-station.state.rainWeekly.label', en: 'Rain week' },
        unit: 'mm',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'rainMonthly',
        quantity: {
          key: 'caps:weather-station.state.rainMonthly.quantity',
          en: 'the rain this month',
        },
        label: { key: 'caps:weather-station.state.rainMonthly.label', en: 'Rain month' },
        unit: 'mm',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'rainYearly',
        quantity: {
          key: 'caps:weather-station.state.rainYearly.quantity',
          en: 'the rain this year',
        },
        label: { key: 'caps:weather-station.state.rainYearly.label', en: 'Rain year' },
        unit: 'mm',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'illuminance',
        quantity: {
          key: 'caps:weather-station.state.illuminance.quantity',
          en: 'the outdoor light level',
        },
        label: { key: 'caps:weather-station.state.illuminance.label', en: 'Light' },
        unit: 'lx',
        icon: 'sun',
      },
      {
        kind: 'numeric',
        field: 'windChill',
        quantity: { key: 'caps:weather-station.state.windChill.quantity', en: 'the wind chill' },
        label: { key: 'caps:weather-station.state.windChill.label', en: 'Wind chill' },
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'heatIndex',
        quantity: { key: 'caps:weather-station.state.heatIndex.quantity', en: 'the heat index' },
        label: { key: 'caps:weather-station.state.heatIndex.label', en: 'Heat index' },
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'blackGlobe',
        quantity: {
          key: 'caps:weather-station.state.blackGlobe.quantity',
          en: 'the black globe temperature',
        },
        label: { key: 'caps:weather-station.state.blackGlobe.label', en: 'Black globe' },
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'wbgt',
        quantity: {
          key: 'caps:weather-station.state.wbgt.quantity',
          en: 'the wet bulb globe temperature',
        },
        label: { key: 'caps:weather-station.state.wbgt.label', en: 'WBGT' },
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'rainHourly',
        quantity: {
          key: 'caps:weather-station.state.rainHourly.quantity',
          en: 'the rain this hour',
        },
        label: { key: 'caps:weather-station.state.rainHourly.label', en: 'Rain hour' },
        unit: 'mm',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'rainTotal',
        quantity: {
          key: 'caps:weather-station.state.rainTotal.quantity',
          en: 'the rain since installation',
        },
        label: { key: 'caps:weather-station.state.rainTotal.label', en: 'Rain total' },
        unit: 'mm',
        icon: 'droplets',
      },
    ],
  },
  'battery': {
    scope: 'device',
    noun: { key: 'caps:battery.noun', en: 'Battery' },
    state: [
      {
        kind: 'numeric',
        field: 'level',
        quantity: { key: 'caps:battery.state.level.quantity', en: 'the battery level' },
        label: { key: 'caps:battery.state.level.label', en: 'Battery' },
        unit: '%',
        icon: 'battery',
      },
      {
        kind: 'boolean',
        field: 'sleeping',
        label: { key: 'caps:battery.state.sleeping.label', en: 'Asleep' },
        whenTrue: { key: 'caps:battery.state.sleeping.whenTrue', en: 'When {device} goes to sleep' },
        whenFalse: { key: 'caps:battery.state.sleeping.whenFalse', en: 'When {device} wakes up' },
        icon: 'moon',
      },
      {
        kind: 'enum',
        field: 'charging',
        label: { key: 'caps:battery.state.charging.label', en: 'Charging' },
        values: [
          {
            value: 'dc',
            label: { key: 'caps:battery.state.charging.values.dc.label', en: 'Charging from mains' },
            phrase: {
              key: 'caps:battery.state.charging.values.dc.phrase',
              en: 'When {device} starts charging',
            },
          },
          {
            value: 'solar',
            label: {
              key: 'caps:battery.state.charging.values.solar.label',
              en: 'Charging from solar',
            },
            phrase: {
              key: 'caps:battery.state.charging.values.solar.phrase',
              en: 'When {device} charges from its solar panel',
            },
          },
          {
            value: 'none',
            label: { key: 'caps:battery.state.charging.values.none.label', en: 'Not charging' },
            phrase: {
              key: 'caps:battery.state.charging.values.none.phrase',
              en: 'When {device} stops charging',
            },
          },
          {
            value: 'unknown',
            label: { key: 'caps:battery.state.charging.values.unknown.label', en: 'Unknown' },
          },
        ],
        icon: 'battery-charging',
      },
      {
        kind: 'enum',
        field: 'chargeState',
        label: { key: 'caps:battery.state.chargeState.label', en: 'Charge state' },
        values: [
          {
            value: 'charging',
            label: { key: 'caps:battery.state.chargeState.values.charging.label', en: 'Charging' },
          },
          {
            value: 'full',
            label: { key: 'caps:battery.state.chargeState.values.full.label', en: 'Full' },
          },
          {
            value: 'idle',
            label: { key: 'caps:battery.state.chargeState.values.idle.label', en: 'Not charging' },
          },
          {
            value: 'unknown',
            label: { key: 'caps:battery.state.chargeState.values.unknown.label', en: 'Unknown' },
          },
        ],
        icon: 'battery-charging',
      },
    ],
    events: {
      onStatusChanged: {
        notOperatorFacing: 'the level / sleeping / charging state triggers each read one field of this change',
      },
    },
    extraEvents: [
      {
        category: EventCategory.DeviceAwake,
        label: { key: 'caps:battery.extraEvents.device.awake.label', en: 'Woke up' },
        phrase: {
          key: 'caps:battery.extraEvents.device.awake.phrase',
          en: 'When {device} wakes up',
        },
        icon: 'sun',
      },
      {
        category: EventCategory.DeviceSleeping,
        label: { key: 'caps:battery.extraEvents.device.sleeping.label', en: 'Went to sleep' },
        phrase: {
          key: 'caps:battery.extraEvents.device.sleeping.phrase',
          en: 'When {device} goes to sleep',
        },
        icon: 'moon',
      },
    ],
  },
  'low-power-sleep': {
    scope: 'device',
    noun: { key: 'caps:low-power-sleep.noun', en: 'Low-power sleep' },
    notOperatorFacing: {
      wakeUp: 'a stream consumer wakes a sleeping camera to watch it; an automation that wants footage asks for the footage',
    },
  },
  'network-link': {
    scope: 'device',
    noun: { key: 'caps:network-link.noun', en: 'Network link' },
    state: [
      {
        kind: 'numeric',
        field: 'signal',
        quantity: { key: 'caps:network-link.state.signal.quantity', en: 'the signal strength' },
        label: { key: 'caps:network-link.state.signal.label', en: 'Signal' },
        unit: '%',
        icon: 'wifi',
      },
      {
        kind: 'enum',
        field: 'type',
        label: { key: 'caps:network-link.state.type.label', en: 'Link type' },
        values: [
          {
            value: 'wifi',
            label: { key: 'caps:network-link.state.type.values.wifi.label', en: 'Wi-Fi' },
          },
          {
            value: 'ethernet',
            label: { key: 'caps:network-link.state.type.values.ethernet.label', en: 'Ethernet' },
          },
          {
            value: 'cellular',
            label: { key: 'caps:network-link.state.type.values.cellular.label', en: 'Cellular' },
          },
          {
            value: 'thread',
            label: { key: 'caps:network-link.state.type.values.thread.label', en: 'Thread' },
          },
          {
            value: 'zigbee',
            label: { key: 'caps:network-link.state.type.values.zigbee.label', en: 'Zigbee' },
          },
          {
            value: 'unknown',
            label: { key: 'caps:network-link.state.type.values.unknown.label', en: 'Unknown' },
          },
        ],
        icon: 'network',
      },
    ],
    events: {
      onStatusChanged: {
        notOperatorFacing: 'the signal / link-type state triggers each read one field of this change',
      },
    },
  },
  'device-status': {
    scope: 'device',
    noun: { key: 'caps:device-status.noun', en: 'Reachability' },
    state: [
      {
        kind: 'boolean',
        field: 'online',
        label: { key: 'caps:device-status.state.online.label', en: 'Online' },
        whenTrue: {
          key: 'caps:device-status.state.online.whenTrue',
          en: 'When {device} comes back online',
        },
        whenFalse: {
          key: 'caps:device-status.state.online.whenFalse',
          en: 'When {device} goes offline',
        },
        icon: 'wifi',
      },
    ],
    events: {
      onStatusChanged: {
        notOperatorFacing: 'the `online` state trigger phrases both edges of this change',
      },
    },
    extraEvents: [
      {
        category: EventCategory.DeviceOnline,
        label: { key: 'caps:device-status.extraEvents.device.online.label', en: 'Came online' },
        phrase: {
          key: 'caps:device-status.extraEvents.device.online.phrase',
          en: 'When {device} comes back online',
        },
        icon: 'wifi',
      },
      {
        category: EventCategory.DeviceOffline,
        label: { key: 'caps:device-status.extraEvents.device.offline.label', en: 'Went offline' },
        phrase: {
          key: 'caps:device-status.extraEvents.device.offline.phrase',
          en: 'When {device} goes offline',
        },
        icon: 'wifi-off',
      },
    ],
  },
  'error': {
    scope: 'device',
    noun: { key: 'caps:error.noun', en: 'Fault' },
    state: [
      {
        kind: 'boolean',
        field: 'active',
        label: { key: 'caps:error.state.active.label', en: 'Fault' },
        whenTrue: { key: 'caps:error.state.active.whenTrue', en: 'When {device} reports a fault' },
        whenFalse: {
          key: 'caps:error.state.active.whenFalse',
          en: 'When the fault of {device} clears',
        },
        icon: 'triangle-alert',
      },
    ],
  },
  'doorbell': {
    scope: 'device',
    noun: { key: 'caps:doorbell.noun', en: 'Doorbell' },
    events: {
      onPressed: {
        category: EventCategory.DoorbellOnPressed,
        label: { key: 'caps:doorbell.events.onPressed.label', en: 'Rang' },
        phrase: { key: 'caps:doorbell.events.onPressed.phrase', en: 'When someone rings {device}' },
        icon: 'bell-ring',
      },
    },
  },
  'doorbell-call': {
    scope: 'device',
    noun: { key: 'caps:doorbell-call.noun', en: 'Doorbell call' },
    notOperatorFacing: {
      getOptions: 'the form data of the doorbell call list — edited on the device page',
      setSettings: 'the doorbell call list — edited on the device page',
      getMine: 'the app form of a person own phones for one doorbell',
      setMine: 'the app choice of a person own phones for one doorbell',
    },
  },
  'event-emitter': {
    scope: 'device',
    noun: { key: 'caps:event-emitter.noun', en: 'Event source' },
    events: {
      onEvent: {
        category: EventCategory.EventEmitted,
        label: { key: 'caps:event-emitter.events.onEvent.label', en: 'Fired an event' },
        phrase: {
          key: 'caps:event-emitter.events.onEvent.phrase',
          en: 'When {device} fires an event',
        },
        icon: 'zap',
      },
    },
  },
  'action-source': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'actions': {
    scope: 'system',
    notOperatorFacing: 'declared actions — run from the Actions page and from the cameras that link them',
  },
  'addon-pages': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'addon-pages-source': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'addon-routes': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'addon-settings': {
    scope: 'system',
    notOperatorFacing: 'addon administration — installed and configured from the Addons page',
  },
  'addon-widgets': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'addon-widgets-source': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'addons': {
    scope: 'system',
    notOperatorFacing: 'addon administration — installed and configured from the Addons page',
  },
  'address-role-source': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'admin-ui': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'ai-actions': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'ai-assist': {
    scope: 'system',
    notOperatorFacing: 'model and training machinery — no device action',
  },
  'ai-engine-runtime': {
    scope: 'system',
    notOperatorFacing: 'model and training machinery — no device action',
  },
  'ai-engines': {
    scope: 'system',
    notOperatorFacing: 'model and training machinery — no device action',
  },
  'alerts': {
    scope: 'system',
    notOperatorFacing: 'the alert centre — read and acknowledged on its own page',
  },
  'app-rules': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'app-source': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'apps': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'artifacts': {
    scope: 'system',
    notOperatorFacing: 'the protected byte store addons keep images in; no screen of its own',
  },
  'audio-analyzer': {
    scope: 'system',
    notOperatorFacing: 'detection pipeline machinery — tuned on the pipeline pages, never actuated per device',
  },
  'audio-codec': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'audit': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'audit-source': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'auth-provider': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'automation-host': {
    scope: 'system',
    notOperatorFacing: 'runs the automations made in the app — an engine, not an action',
  },
  'backup': {
    scope: 'system',
    notOperatorFacing: 'system backups — run and restored from the Backups page',
  },
  'board-key-source': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'broker': {
    scope: 'system',
    notOperatorFacing: 'message-broker connections — configured, not actuated',
  },
  'calendar-digest-adoption': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'calendar-source': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'calendars': {
    scope: 'system',
    notOperatorFacing: 'calendars feed schedules and conditions, not device actions',
  },
  'calendars-edit': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'calendars-read': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'camera-controls': {
    scope: 'system',
    notOperatorFacing: 'what a notification shows under a camera: a person taps it, it is not an automation step',
  },
  'climate-window': {
    scope: 'system',
    notOperatorFacing: 'the per-climate window contacts and alert threshold — authored in the Customize tab, read by the climate window watcher',
  },
  'cluster-update': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'composer': {
    scope: 'system',
    notOperatorFacing: 'device composition — an authoring tool, not an action',
  },
  'core-blocks': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'custom-model-registry': {
    scope: 'system',
    notOperatorFacing: 'model and training machinery — no device action',
  },
  'dashboards': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'data-store-provider': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'database-snapshot': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'daylight-phase': {
    scope: 'system',
    notOperatorFacing: 'the day/night phase authority — configured in System settings, not a device action',
  },
  'decoder': {
    scope: 'system',
    notOperatorFacing: 'detection pipeline machinery — tuned on the pipeline pages, never actuated per device',
  },
  'device-adoption': {
    scope: 'system',
    notOperatorFacing: 'device adoption — an onboarding flow, not an action',
  },
  'device-credentials': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'device-export': {
    scope: 'system',
    notOperatorFacing: 'exports to other ecosystems — configured on the export pages',
  },
  'device-history': {
    scope: 'system',
    notOperatorFacing: 'recorded history of device state — read by charts, not actuated',
  },
  'device-manager': {
    scope: 'system',
    notOperatorFacing: 'the device registry itself — rename, move and remove are administration',
  },
  'device-provider': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'device-removal-hook': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'device-state': {
    scope: 'system',
    notOperatorFacing: 'the runtime-state mirror every trigger already reads through',
  },
  'device-tiles': {
    scope: 'system',
    notOperatorFacing: 'what a small surface draws and taps (notification, watch, widget): a person taps it, it is not an automation step',
  },
  'display-palette': {
    scope: 'system',
    notOperatorFacing: 'the cluster display palette — one colour table for every client, not a device action',
  },
  'egress-routes': {
    scope: 'system',
    notOperatorFacing: 'network administration of the cluster — addresses, mesh, tunnels',
  },
  'embedding-encoder': {
    scope: 'system',
    notOperatorFacing: 'model and training machinery — no device action',
  },
  'face-gallery': {
    scope: 'system',
    notOperatorFacing: 'the face gallery — curated on its own page',
  },
  'failure-contribution': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'fan-presets': {
    scope: 'system',
    notOperatorFacing: 'the per-fan presets — authored in the Customize presets editor, applied through the actions the exports list',
  },
  'filesystem-browse': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'geocoder': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'hero-layout': {
    scope: 'system',
    notOperatorFacing: 'the device hero model — read-only data the UI draws, never actuated',
  },
  'home-change': {
    scope: 'system',
    notOperatorFacing: 'changes an assistant proposes and a person confirms, each made by the capability that owns it',
  },
  'home-read': {
    scope: 'system',
    notOperatorFacing: 'questions about the whole home, each answered from the capabilities that own it',
  },
  'integration-instances': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'integrations': {
    scope: 'system',
    notOperatorFacing: 'addon administration — installed and configured from the Addons page',
  },
  'ir-library': {
    scope: 'system',
    notOperatorFacing: 'a read-only code database the remote editor browses; never actuated',
  },
  'job-source': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'jobs': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'keychain': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'keychain-admin': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'live-view-link': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'llm': { scope: 'system', notOperatorFacing: 'model and training machinery — no device action' },
  'load-contribution': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'local-network': {
    scope: 'system',
    notOperatorFacing: 'network administration of the cluster — addresses, mesh, tunnels',
  },
  'lock-guest-access': {
    scope: 'system',
    notOperatorFacing: 'the guest PINs of a lock, managed from its access tab',
  },
  'log-channels': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'log-destination': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'login-method': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'map-provider': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'media-cast': {
    scope: 'system',
    notOperatorFacing: 'casting is a viewer app surface, not a device action',
  },
  'media-library': {
    scope: 'system',
    notOperatorFacing: 'the media library is a viewer app surface, not a device action',
  },
  'media-link-save': {
    scope: 'system',
    notOperatorFacing: 'saving a link is asked by the Media app, not a device action',
  },
  'media-player-commands': {
    scope: 'system',
    notOperatorFacing: 'the per-device command map — authored in the Customize commands editor, pressed through the media player',
  },
  'media-transcode': {
    scope: 'system',
    notOperatorFacing: 'converting a film is how the media app plays it, not a device action',
  },
  'media-youtube': {
    scope: 'system',
    notOperatorFacing: 'YouTube in Media is a viewer app surface, not a device action',
  },
  'mesh-network': {
    scope: 'system',
    notOperatorFacing: 'network administration of the cluster — addresses, mesh, tunnels',
  },
  'metrics-provider': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'migrations': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'model-convert': {
    scope: 'system',
    notOperatorFacing: 'model and training machinery — no device action',
  },
  'model-distributor': {
    scope: 'system',
    notOperatorFacing: 'model and training machinery — no device action',
  },
  'mqtt-broker': {
    scope: 'system',
    notOperatorFacing: 'network administration of the cluster — addresses, mesh, tunnels',
  },
  'net-files': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'net-hosts': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'net-reach': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'network-access': {
    scope: 'system',
    notOperatorFacing: 'network administration of the cluster — addresses, mesh, tunnels',
  },
  'network-quality': {
    scope: 'system',
    notOperatorFacing: 'network administration of the cluster — addresses, mesh, tunnels',
  },
  'node-certificates': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'node-removal-hook': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'node-streams': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'nodes': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'notification-answers': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'notification-audience': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'notification-groups': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'notification-output': {
    scope: 'system',
    notOperatorFacing: 'notification delivery — reached through notifier devices and rules',
  },
  'notification-own-history': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'notification-rules': {
    scope: 'system',
    notOperatorFacing: 'notification rules — authored on their own page',
  },
  'notification-send': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'notification-source': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'oauth-integration': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'osd-manager': {
    scope: 'system',
    notOperatorFacing: 'detection pipeline machinery — tuned on the pipeline pages, never actuated per device',
  },
  'permissions': {
    scope: 'system',
    notOperatorFacing: 'who may use which feature of the apps — a cluster policy, not an action on a device',
  },
  'personal-device-app': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'personal-device-self': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'pickable-entities': {
    scope: 'system',
    notOperatorFacing: 'a read bridge the admin pickers use; the operator sees the pickers, not the cap',
  },
  'pipeline-executor': {
    scope: 'system',
    notOperatorFacing: 'detection pipeline machinery — tuned on the pipeline pages, never actuated per device',
  },
  'pipeline-orchestrator': {
    scope: 'system',
    notOperatorFacing: 'detection pipeline machinery — tuned on the pipeline pages, never actuated per device',
  },
  'pipeline-runner': {
    scope: 'system',
    notOperatorFacing: 'detection pipeline machinery — tuned on the pipeline pages, never actuated per device',
  },
  'places': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'plate-gallery': {
    scope: 'system',
    notOperatorFacing: 'the plate gallery — curated on its own page',
  },
  'platform-probe': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'record-entries': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'recording-archive': {
    scope: 'system',
    notOperatorFacing: 'storage administration — locations, retention and migrations, not a device action',
  },
  'recording-export': {
    scope: 'system',
    notOperatorFacing: 'recording exports — requested from the timeline, not an automation step',
  },
  'records': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'remote': {
    scope: 'system',
    notOperatorFacing: 'the per-device remote setup — authored in the Customize remote editor, sent through the remote UI',
  },
  'remote-layout-components': {
    scope: 'system',
    notOperatorFacing: 'the palette of the remote template editor — read-only data, never actuated',
  },
  'retention-source': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'schedulers': {
    scope: 'system',
    notOperatorFacing: 'time schedulers — authored on their own page, not device actions',
  },
  'server-management': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'service-source': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'services': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'settings-store': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'sharing': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'site-modes': {
    scope: 'system',
    notOperatorFacing: 'the season and holiday authority — configured in System settings, not a device action',
  },
  'smtp-provider': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'sso-bridge': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'storage': {
    scope: 'system',
    notOperatorFacing: 'storage administration — locations, retention and migrations, not a device action',
  },
  'storage-admin': {
    scope: 'system',
    notOperatorFacing: 'storage administration — locations, retention and migrations, not a device action',
  },
  'storage-evictable': {
    scope: 'system',
    notOperatorFacing: 'storage administration — locations, retention and migrations, not a device action',
  },
  'storage-migration': {
    scope: 'system',
    notOperatorFacing: 'storage administration — locations, retention and migrations, not a device action',
  },
  'storage-occupancy': {
    scope: 'system',
    notOperatorFacing: 'storage administration — locations, retention and migrations, not a device action',
  },
  'storage-provider': {
    scope: 'system',
    notOperatorFacing: 'storage administration — locations, retention and migrations, not a device action',
  },
  'stream-broker': {
    scope: 'system',
    notOperatorFacing: 'detection pipeline machinery — tuned on the pipeline pages, never actuated per device',
  },
  'system': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'tags': {
    scope: 'system',
    notOperatorFacing: 'tags are managed from the tag picker and the tags manager, not actuated',
  },
  'template': {
    scope: 'system',
    notOperatorFacing: 'operator-authored templates — edited in their own editor, never actuated',
  },
  'terminal-session': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'toast': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'training': {
    scope: 'system',
    notOperatorFacing: 'model and training machinery — no device action',
  },
  'training-provider': {
    scope: 'system',
    notOperatorFacing: 'model and training machinery — no device action',
  },
  'turn-provider': {
    scope: 'system',
    notOperatorFacing: 'network administration of the cluster — addresses, mesh, tunnels',
  },
  'user-management': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'user-passkeys': {
    scope: 'system',
    notOperatorFacing: 'identity and access administration — users, sign-in and secrets',
  },
  'vector-store': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
  'viewer-ui': {
    scope: 'system',
    notOperatorFacing: 'admin UI plumbing — pages, widgets and routes, not something a device does',
  },
  'weather-forecast': {
    scope: 'system',
    notOperatorFacing: 'a forecast is read by people and widgets, not a device action',
  },
  'weather-forecast-admin': {
    scope: 'system',
    notOperatorFacing: 'cluster administration — nodes, server package, metrics',
  },
  'weather-forecast-source': {
    scope: 'system',
    notOperatorFacing: 'internal plumbing between addons — never operator-facing',
  },
}
