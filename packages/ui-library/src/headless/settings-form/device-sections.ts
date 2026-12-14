/**
 * Which device-aggregate sections a surface hosts, in what order, and who may
 * edit them. Platform-free (no DOM): the Config tab, the Export tab, the
 * Extensions card, the role check.
 */
import {
  EXTENSION_HOST_DEVICE_TYPES,
  type ConfigField,
  type ConfigFieldWithValue,
  type ConfigSection,
  type ConfigSectionWithValues,
  type ConfigUISchemaWithValues,
  type DeviceType,
} from '@dominevo/types'
import { fieldMeta } from './schema'

/**
 * device-export aggregator helpers — shared between `DeviceDetail` (which
 * surfaces the Export top-level tab) and `DeviceAggregateSection` (which
 * filters export sections OUT of the default Config view and renders
 * them when explicitly requested).
 *
 * `device-export` is a collection cap (HAP / Alexa / HA-MQTT) where every
 * provider contributes a per-device section via the framework
 * `getDeviceSettingsContribution(deviceId)` method. The contributions
 * already declare `tab: 'export'` + a tab declaration with `order: 80`,
 * but they default to `location: 'settings'` — which would render them
 * under the Config tab. We hoist them client-side into a dedicated
 * top-level "Export" tab without touching the cap or any addon.
 *
 * Detection rule — the SECTION's own declaration first, the field tags
 * second:
 *
 *   1. `section.tab === 'export'` — what every device-export contributor
 *      already declares, alongside the matching `tabs[]` entry.
 *   2. any field tagged `writerCapName === 'device-export'` (injected by
 *      the device-manager aggregator) — the fallback for a contributor
 *      that omits the tab.
 *
 * Rule 1 was added after rule 2 alone put the same cap's sections in two
 * different tabs. `tagField` (device-aggregation-merge.ts) deliberately
 * skips structural field types — `separator` / `info` / `button` have no
 * writer to route a patch back to — so a device-export provider whose
 * contribution is currently ONLY an `info` placeholder ("Not configured",
 * "no instance enabled yet") carried no marker at all. Alexa and HomeKit
 * were hoisted because they have editable fields; Home Assistant's
 * placeholder-only section fell through to Config → Export. Placement must
 * not depend on whether an addon happens to have something to configure
 * yet, so it is read from what the contributor DECLARES.
 */
export const DEVICE_EXPORT_CAP_NAME = 'device-export'
export const DEVICE_EXPORT_TAB_ID = 'export'
export const DEVICE_EXPORT_TAB_LABEL = 'Export'
/** Mirrors the `tabs[].order` declared by every device-export addon. */
export const DEVICE_EXPORT_TAB_ORDER = 80

/**
 * Recursively walk a field tree looking for a `writerCapName === 'device-export'`
 * marker. Returns true on the first match so callers can short-circuit.
 *
 * The discriminated union for `ConfigField` covers both the raw (no-value)
 * and the hydrated (with-value) shapes — the marker lives on
 * `ConfigFieldBase`, so it's visible on either branch. We accept the union
 * `ConfigField | ConfigFieldWithValue` so a single helper serves both
 * call sites.
 */
function fieldCarriesExportWriter(field: ConfigField | ConfigFieldWithValue): boolean {
  // Structural variants (separator/info/object-array/widget/addon-action-button)
  // never carry writer metadata. Narrowing by `type` avoids casts.
  if (
    field.type === 'separator' ||
    field.type === 'info' ||
    field.type === 'object-array' ||
    field.type === 'widget' ||
    field.type === 'addon-action-button' ||
    field.type === 'device-action-button'
  ) {
    return false
  }
  if (field.type === 'group') {
    return field.fields.some(fieldCarriesExportWriter)
  }
  if (field.type === 'sub-tabs') {
    return field.tabs.some((tab) => tab.fields.some(fieldCarriesExportWriter))
  }
  return field.writerCapName === DEVICE_EXPORT_CAP_NAME
}

/**
 * True when the section belongs to the device's top-level Export tab. Used
 * to (a) hoist it there from `DeviceDetail` and (b) exclude it from the
 * default Config tab so it doesn't render twice.
 *
 * A section qualifies when it DECLARES the export tab, or — fallback — when
 * any of its fields carries the `device-export` writer tag. See the module
 * docblock for why the declaration has to come first.
 */
export function isDeviceExportSection(section: ConfigSection | ConfigSectionWithValues): boolean {
  if (section.tab === DEVICE_EXPORT_TAB_ID) return true
  return section.fields.some(fieldCarriesExportWriter)
}

/**
 * Where the D648 Extensions card is shown (D676 ruling 4). Its only host type
 * is the camera, and on a camera the Customize tab now carries both halves —
 * `linked-devices` in Links, the doorbell in the Doorbell card — so the card
 * leaves the Config tab. The cap, both slots and both owners stay; their
 * deletion is slice 6. Detected by the widget id, the same way
 * `device-export-tab.ts` detects its sections: from what is declared.
 */
export const EXTENSIONS_PANEL_WIDGET_ID = 'host/extensions-panel'

function fieldIsExtensionsPanel(field: ConfigField | ConfigFieldWithValue): boolean {
  if (field.type === 'widget') return field.widgetId === EXTENSIONS_PANEL_WIDGET_ID
  if (field.type === 'group') return field.fields.some(fieldIsExtensionsPanel)
  if (field.type === 'sub-tabs')
    return field.tabs.some((tab) => tab.fields.some(fieldIsExtensionsPanel))
  return false
}

export function isExtensionsPanelSection(
  section: ConfigSection | ConfigSectionWithValues,
): boolean {
  return section.fields.some(fieldIsExtensionsPanel)
}

/**
 * L4 (final review, D676): the Extensions card left Config for EVERYONE, but
 * its new home (Customize) is admin-only (ruling 1) — `deviceExtension.listSlots`
 * is `protected`, so a non-admin used to see linked devices and doorbell
 * sources and would otherwise see them nowhere. Shown READ-ONLY on Config for
 * whoever cannot open Customize; an admin keeps it there only, never twice.
 */
export function showReadOnlyExtensionsInConfig(
  deviceType: DeviceType | undefined,
  isAdmin: boolean,
): boolean {
  return !isAdmin && deviceType !== undefined && EXTENSION_HOST_DEVICE_TYPES.includes(deviceType)
}

/**
 * What the device page's default Config tab renders (no `sectionFilter`):
 * everything EXCEPT the sections another surface hosts — a `top-tab`
 * section (its own top-level tab), a `hero` section (under the device's hero
 * card, D915), an Export section (the Export tab), and
 * the D648 Extensions card (the Customize tab, D676 ruling 4). One predicate,
 * so each exclusion is armed by a spec rather than by a render.
 */
export function isConfigTabSection(section: ConfigSection | ConfigSectionWithValues): boolean {
  return (
    section.location !== 'top-tab' &&
    section.location !== 'hero' &&
    !isDeviceExportSection(section) &&
    !isExtensionsPanelSection(section)
  )
}

/**
 * Whether the Config top-level tab has anything to show. When the only
 * remaining Config content was the removed Identity section, Config must
 * leave the tab bar — an empty Config tab reads as broken. Pending
 * aggregate answers keep the tab (D315: not-yet-known ≠ absent).
 */
export function hasConfigTabContent(
  sections: readonly (ConfigSection | ConfigSectionWithValues)[] | undefined,
  deviceType: DeviceType | undefined,
  isAdmin: boolean,
  aggregateSettled: boolean,
): boolean {
  if (!aggregateSettled) return true
  if (showReadOnlyExtensionsInConfig(deviceType, isAdmin)) return true
  return (sections ?? []).some(isConfigTabSection)
}

// `super_admin` retired with the caps-only auth refactor — `admin` is
// now the top role. Rank levels kept for forward-compat with `minRole`
// declarations on legacy config UI schemas.
export function canEditField(isAdmin: boolean, minRole: string | undefined): boolean {
  if (!minRole) return true // default — handled by cap-level auth
  // v2 auth: only two tiers (admin / non-admin). Any `minRole` other than
  // the literal `admin` is treated as "no restriction" — non-admin
  // visibility is controlled by the cap's scope grants, not this field.
  if (minRole === 'admin') return isAdmin
  return true
}

/**
 * Sort sections by (tab, order) so the tab bar produced downstream
 * groups them deterministically. Used for the settings-only aggregate —
 * live contributions have their own renderer on the Overview tab.
 *
 * Export-tab sections (HAP / Alexa / HA-MQTT) deliberately sort by
 * `section.id` alphabetically instead of `order` so the operator sees a
 * stable layout regardless of which export addon happened to pick which
 * `order` value. Every export addon contributes to the same tab so the
 * comparator only flips for that tab — the rest of the schema keeps its
 * existing (tab, order) ordering.
 */
export function orderSections(
  schema: ConfigUISchemaWithValues | null | undefined,
): ConfigUISchemaWithValues | null {
  if (!schema) return null
  const ordered = [...schema.sections].toSorted((a, b) => {
    const tA = a.tab ?? 'general'
    const tB = b.tab ?? 'general'
    if (tA !== tB) return tA.localeCompare(tB)
    if (isDeviceExportSection(a) && isDeviceExportSection(b)) {
      return a.id.localeCompare(b.id)
    }
    return (a.order ?? 0) - (b.order ?? 0)
  })
  const out: ConfigUISchemaWithValues = { sections: ordered }
  return schema.tabs ? { ...out, tabs: schema.tabs } : out
}

export function forceReadonlyOnSection(section: ConfigSectionWithValues): ConfigSectionWithValues {
  return {
    ...section,
    fields: section.fields.map(forceReadonly),
  }
}

export function forceReadonly(field: ConfigFieldWithValue): ConfigFieldWithValue {
  // Structural fields (separator/info/button/object-array) have no
  // editable control and are not `ConfigFieldBase`-derived, so they
  // lack `readonlyField`. They're always "readonly" by nature — return
  // them unchanged.
  if (
    field.type === 'separator' ||
    field.type === 'info' ||
    field.type === 'button' ||
    field.type === 'object-array'
  ) {
    return field
  }
  return { ...field, readonlyField: true }
}

export function enforceRoleAcl(
  schema: ConfigUISchemaWithValues | null,
  isAdmin: boolean,
): ConfigUISchemaWithValues | null {
  if (!schema) return schema
  return {
    ...schema,
    sections: schema.sections.map((section) => ({
      ...section,
      fields: section.fields.map((field) => {
        const meta = fieldMeta(field)
        if (!meta) return field
        return canEditField(isAdmin, meta.minRole) ? field : forceReadonly(field)
      }),
    })),
  }
}
