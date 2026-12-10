/**
 * `event-emitter` double-press — server-side `ConfigUISchema` builder and
 * form-patch parser (D1147), registered against the `event-double-press`
 * builderId in `device-config-contribution.ts`. Same archetype as
 * `day-night-config-schema.ts`: `getOptions` says what the device is set to
 * and may be set to, one `setSettings` applies a partial change.
 *
 * Field keys use the `doublePress_` prefix so a flat form patch can be
 * re-parsed by {@link parseDoublePressFormPatch}.
 */
import type {
  ConfigField,
  ConfigUISchema,
  DoublePressOptions,
  DoublePressSettingsPatch,
} from '@dominevo/types'

const WINDOW_STEP_MS = 50

/**
 * The opt-in as a section of the device page. `null` when the device declares
 * no press to pair, so the page does not offer a control that can do nothing.
 */
export function buildDoublePressConfigSchema(options: DoublePressOptions): ConfigUISchema | null {
  if (!options.supported) return null
  const fields: ConfigField[] = [
    {
      type: 'boolean',
      key: 'doublePress_enabled',
      label: 'Detect double press',
      labelKey: 'server:fields.doublePress_enabled.label',
      description:
        'A single press is then delivered once the window below has passed, and two presses of the same button inside it arrive as one double press.',
      descriptionKey: 'server:fields.doublePress_enabled.description',
      default: options.enabled,
    },
    {
      type: 'number',
      key: 'doublePress_windowMs',
      label: 'Double press window',
      labelKey: 'server:fields.doublePress_windowMs.label',
      unit: 'ms',
      min: options.minWindowMs,
      max: options.maxWindowMs,
      step: WINDOW_STEP_MS,
      default: options.windowMs,
    },
  ]
  return {
    sections: [
      {
        id: 'double-press',
        tab: 'general',
        title: 'Double press',
        titleKey: 'server:doublePressConfig.s_double-press.title',
        columns: 2,
        fields,
      },
    ],
  }
}

/** A flat form patch as the `setSettings` payload; empty when no field changed. */
export function parseDoublePressFormPatch(
  patch: Record<string, unknown>,
): DoublePressSettingsPatch {
  const out: DoublePressSettingsPatch = {}
  if (typeof patch['doublePress_enabled'] === 'boolean') {
    out.enabled = patch['doublePress_enabled']
  }
  if ('doublePress_windowMs' in patch) {
    const value = Number(patch['doublePress_windowMs'])
    if (Number.isInteger(value)) out.windowMs = value
  }
  return out
}
