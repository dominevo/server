/**
 * The one registry of Customize kinds (D1098, phase 1): every kind of
 * `CUSTOMIZE_KINDS` wired to the implementation that exists today. Nothing here
 * changes behaviour. A kind implements every piece or says why it does not need
 * it: every reason is read from `customize-declarations.ts` (the guard judges
 * that data), and `customize-kind-contract.spec` is the authority that no kind
 * carries a gap.
 */
import { LINKED_TRIGGER_TEMPLATE_ID } from '@dominevo/types'
import { planCustomizationSave } from './customization-save'
import { CUSTOMIZE_REASONS } from './customize-declarations'
import {
  CUSTOMIZE_KINDS,
  type CustomizeKind,
  type CustomizeKindSpec,
  type CustomizeRegistry,
} from './customize-spec'
import { ProviderItem } from './kinds/ProviderRows'
import { KeyedArrayCard } from './keyed/KeyedArrayCard'
import { KeyedArrayItemDialog } from './keyed/KeyedArrayItemDialog'
import { EventPulseDialog } from './event/EventPulseDialog'
import { LinkedActionItem } from './kinds/LinkedActionsCard'
import { LinkedCameraItem } from './kinds/LinkedCamerasRows'
import { UsedByItem } from './kinds/UsedByRows'
import { RemoteEditor } from './config/ConfigCustomizeList'
import { LinkedDeviceItem, useLinkedDevices } from './kinds/LinkedDevicesRows'
import { OverrideFieldRow } from './override-row/OverrideFieldRow'
import { FollowSwitchToggle } from './scalar/FollowSwitchToggle'
import { ScalarOverrideDialog } from './scalar/ScalarOverrideDialog'
import { SourceSelectorActionsDialog } from './source-selector/SourceSelectorActionsDialog'
import { SourceSelectorDevicesDialog } from './source-selector/SourceSelectorDevicesDialog'
import { CapLinkDialog, CapLinkSourceCell } from './table/CapLinkRow'
import { ConfigValueCell } from './table/ConfigRowCells'
import { EventActionsCell } from './table/EventRowCells'
import { RowActiveSwitch } from './table/RowActiveSwitch'
import { ScalarSourceCell } from './table/ScalarRowParts'
import { TriggerButtons, TriggerItem } from './triggers/TriggerRowCells'
import { TriggerDialog } from './triggers/TriggerDialog'
import { useDeviceLinks } from './triggers/useDeviceLinks'
import { useConfirmRemove } from './use-confirm-remove'

const COMPOSITION_STAMP = {
  present: { field: 'expectedUpdatedAt', plan: planCustomizationSave },
}
/** The discriminant of a kind a fields feature stores under `customizeKind` (D1098). */
function customizeKindDiscriminant(value: string) {
  return { present: { key: 'customizeKind', value } }
}

const FIELDS_DISCRIMINANT = { present: { key: 'kind', value: 'fields' } }
const CONFIRM_REMOVE = { present: { confirm: useConfirmRemove } }
const ROW_SWITCH = { present: { control: RowActiveSwitch } }

/**
 * The generic scalar row: `ScalarSourceCell` -> `ScalarDialogHost` ->
 * `ScalarOverrideDialog` -> `SourceSelector`. Power source and lock door sensor
 * have NO component of their own, they are scalar targets rendered by it.
 */
/** The linked side of every kind whose record names a source device in another record: one list. */
const USED_BY = { present: { view: UsedByItem } }

const SCALAR_ROW = { present: { component: ScalarSourceCell } }
const SCALAR_DIALOG = { present: { component: ScalarOverrideDialog } }

export const CUSTOMIZE_REGISTRY: CustomizeRegistry = {
  'field-override': {
    kind: 'field-override',
    storage: {
      shape: 'composition-feature',
      discriminant: FIELDS_DISCRIMINANT,
    },
    owner: {
      row: { present: { component: OverrideFieldRow } },
      dialog: { present: { component: ScalarOverrideDialog } },
      remove: CONFIRM_REMOVE,
      enabled: ROW_SWITCH,
    },
    linkedSide: USED_BY,
    stamp: COMPOSITION_STAMP,
  },
  'power-source': {
    kind: 'power-source',
    // The stored feature names its kind (`customizeKind`), stamped by a core-blocks migration.
    storage: {
      shape: 'composition-feature',
      discriminant: customizeKindDiscriminant('power-source'),
    },
    owner: {
      row: SCALAR_ROW,
      // The formula dialog appears only through `FormulaEntryButton` when
      // `row.otherFormula && !followOffered`; the edit dialog is the SourceSelector one.
      dialog: SCALAR_DIALOG,
      remove: CONFIRM_REMOVE,
      enabled: ROW_SWITCH,
    },
    linkedSide: USED_BY,
    stamp: COMPOSITION_STAMP,
  },
  'lock-door-sensor': {
    kind: 'lock-door-sensor',
    storage: {
      shape: 'composition-feature',
      discriminant: customizeKindDiscriminant('lock-door-sensor'),
    },
    owner: {
      row: SCALAR_ROW,
      dialog: SCALAR_DIALOG,
      remove: CONFIRM_REMOVE,
      enabled: ROW_SWITCH,
    },
    linkedSide: USED_BY,
    stamp: COMPOSITION_STAMP,
  },
  'follow-switch': {
    kind: 'follow-switch',
    // ON stores nothing and OFF stores an opt-out feature that names its kind.
    storage: {
      shape: 'composition-feature',
      discriminant: customizeKindDiscriminant('follow-switch'),
    },
    owner: {
      row: { present: { component: FollowSwitchToggle } },
      dialog: {
        notNeeded: CUSTOMIZE_REASONS['follow-switch.dialog'],
      },
      remove: {
        notNeeded: CUSTOMIZE_REASONS['follow-switch.remove'],
      },
      enabled: { present: { control: FollowSwitchToggle } },
    },
    linkedSide: {
      notNeeded: CUSTOMIZE_REASONS['follow-switch.linkedSide'],
    },
    stamp: COMPOSITION_STAMP,
  },
  'keyed-items': {
    kind: 'keyed-items',
    storage: {
      shape: 'composition-feature',
      discriminant: FIELDS_DISCRIMINANT,
    },
    owner: {
      row: { present: { component: KeyedArrayCard } },
      dialog: { present: { component: KeyedArrayItemDialog } },
      remove: CONFIRM_REMOVE,
      enabled: ROW_SWITCH,
    },
    linkedSide: USED_BY,
    stamp: COMPOSITION_STAMP,
  },
  event: {
    kind: 'event',
    storage: {
      shape: 'composition-feature',
      discriminant: FIELDS_DISCRIMINANT,
    },
    owner: {
      row: { present: { component: EventActionsCell } },
      dialog: { present: { component: EventPulseDialog } },
      remove: CONFIRM_REMOVE,
      enabled: ROW_SWITCH,
    },
    linkedSide: USED_BY,
    stamp: COMPOSITION_STAMP,
  },
  'config-extension': {
    kind: 'config-extension',
    storage: {
      shape: 'composition-feature',
      discriminant: FIELDS_DISCRIMINANT,
    },
    owner: {
      row: { present: { component: ConfigValueCell } },
      // The remote's modal keeps its edit in the tab's draft (config-draft); the presets card edits its list in place.
      dialog: { present: { component: RemoteEditor } },
      remove: {
        notNeeded: CUSTOMIZE_REASONS['config-extension.remove'],
      },
      enabled: {
        notTogglable: CUSTOMIZE_REASONS['config-extension.enabled'],
      },
    },
    // A remote's buttons and transmitter name other devices: the remote is the owner.
    linkedSide: USED_BY,
    stamp: COMPOSITION_STAMP,
  },
  'cap-link': {
    kind: 'cap-link',
    storage: {
      shape: 'composition-feature',
      discriminant: { present: { key: 'kind', value: 'capLink' } },
    },
    owner: {
      row: { present: { component: CapLinkSourceCell } },
      // The `SourceSelector` device step; Remove asks `useConfirmRemove`, the Switch is the stored `enabled`.
      dialog: { present: { component: CapLinkDialog } },
      remove: CONFIRM_REMOVE,
      enabled: ROW_SWITCH,
    },
    linkedSide: USED_BY,
    stamp: COMPOSITION_STAMP,
  },
  'linked-devices': {
    kind: 'linked-devices',
    storage: {
      shape: 'extension-slot',
      discriminant: { present: { key: 'slot', value: 'linked-devices' } },
    },
    owner: {
      row: { present: { component: LinkedDeviceItem } },
      dialog: { present: { component: SourceSelectorDevicesDialog } },
      remove: CONFIRM_REMOVE,
      enabled: { notTogglable: CUSTOMIZE_REASONS['linked-devices.enabled'] },
    },
    // The camera side: cameras that link this device, read from their slots.
    linkedSide: { present: { view: LinkedCameraItem } },
    // `useLinkedDevices` reads `slot.updatedAt`, a save sends it as `expectedUpdatedAt`.
    stamp: { present: { field: 'expectedUpdatedAt', plan: useLinkedDevices } },
  },
  'linked-actions': {
    kind: 'linked-actions',
    storage: {
      shape: 'action-links',
      discriminant: {
        notNeeded: CUSTOMIZE_REASONS['linked-actions.discriminant'],
      },
    },
    owner: {
      row: { present: { component: LinkedActionItem } },
      dialog: { present: { component: SourceSelectorActionsDialog } },
      remove: CONFIRM_REMOVE,
      enabled: { notTogglable: CUSTOMIZE_REASONS['linked-actions.enabled'] },
    },
    linkedSide: {
      notNeeded: CUSTOMIZE_REASONS['linked-actions.linkedSide'],
    },
    stamp: { present: { field: 'expectedUpdatedAt', plan: LinkedActionItem } },
  },
  'triggered-by': {
    kind: 'triggered-by',
    storage: {
      shape: 'automation',
      discriminant: {
        present: { key: 'templateId', value: LINKED_TRIGGER_TEMPLATE_ID },
      },
    },
    owner: {
      row: { present: { component: TriggerItem } },
      dialog: { present: { component: TriggerDialog } },
      // The row's remove asks `useConfirmRemove` first, then drops the row from the draft.
      remove: CONFIRM_REMOVE,
      enabled: { present: { control: TriggerButtons } },
    },
    // The source device lists the link under "Controls", through the same row (D1251).
    linkedSide: { present: { view: TriggerItem } },
    // `useDeviceLinks` sends the stamp it read and chains the one each write returns.
    stamp: { present: { field: 'expectedUpdatedAt', plan: useDeviceLinks } },
  },
  provider: {
    kind: 'provider',
    // Not a record of ours (D62): the activation `setWrapperActive` writes, read back through `getBindings`.
    storage: {
      shape: 'binding-activation',
      discriminant: { notNeeded: CUSTOMIZE_REASONS['provider.discriminant'] },
    },
    owner: {
      row: { present: { component: ProviderItem } },
      dialog: { notNeeded: CUSTOMIZE_REASONS['provider.dialog'] },
      remove: { notNeeded: CUSTOMIZE_REASONS['provider.remove'] },
      enabled: { notTogglable: CUSTOMIZE_REASONS['provider.enabled'] },
    },
    linkedSide: { notNeeded: CUSTOMIZE_REASONS['provider.linkedSide'] },
    stamp: { notNeeded: CUSTOMIZE_REASONS['provider.stamp'] },
  },
}

/** The spec of one kind. */
export function customizeSpecOf(kind: CustomizeKind): CustomizeKindSpec {
  return CUSTOMIZE_REGISTRY[kind]
}

/** Every registered spec in list order. */
export function customizeSpecs(): readonly CustomizeKindSpec[] {
  return CUSTOMIZE_KINDS.map(customizeSpecOf)
}
