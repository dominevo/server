/**
 * `doorbell-call` — server-side `ConfigUISchema` builder and form-patch parser (D1160),
 * registered against the `doorbell-call` builderId in `device-config-contribution.ts`. Same
 * archetype as `double-press-config-schema.ts`: `getOptions` says who the doorbell reaches and
 * who it may reach, one `setSettings` replaces the list.
 */
import {
  DOORBELL_CALL_DEFAULT_MODE,
  DOORBELL_CALL_MAX_ENTRIES,
  DOORBELL_CALL_MODES,
  DoorbellCallModeSchema,
  DoorbellCallRecipientSchema,
  type ConfigField,
  type ConfigOption,
  type ConfigUISchema,
  type DoorbellCallEntry,
  type DoorbellCallMode,
  type DoorbellCallOptions,
  type DoorbellCallSettingsPatch,
} from '@dominevo/types'

const ENTRIES_KEY = 'doorbellCall_entries'
const NOT_CALLABLE_KEY = 'doorbellCall_notCallable'
const CALLS_ONLY_KEY = 'doorbellCall_callsOnly'

const MODE_OPTIONS: Readonly<Record<DoorbellCallMode, ConfigOption>> = {
  call: {
    value: 'call',
    label: 'Call',
    labelKey: 'server:fields.doorbellCall_mode.options.call',
  },
  notification: {
    value: 'notification',
    label: 'Notification',
    labelKey: 'server:fields.doorbellCall_mode.options.notification',
  },
  both: {
    value: 'both',
    label: 'Call and notification',
    labelKey: 'server:fields.doorbellCall_mode.options.both',
  },
}

function recipientOptions(options: DoorbellCallOptions): ConfigOption[] {
  const offered = options.candidates.map((candidate) => ({
    value: candidate.recipient,
    label: candidate.label,
  }))
  const known = new Set(offered.map((option) => option.value))
  // A stored recipient that is gone (a removed phone) stays visible until the operator removes it.
  const stale = options.entries
    .filter((entry) => !known.has(entry.recipient))
    .map((entry) => ({ value: entry.recipient, label: entry.recipient }))
  return [...offered, ...stale]
}

/**
 * The recipients a `call` entry would not ring right now, named above the list: without it such
 * an entry reaches nobody and nothing says so. `null` when every recipient can be called, or
 * when the provider did not say.
 */
function notCallableField(options: DoorbellCallOptions): ConfigField | null {
  const names = options.candidates
    .filter((candidate) => candidate.canBeCalled === false)
    .map((candidate) => candidate.label)
  if (names.length === 0) return null
  return {
    type: 'info',
    key: NOT_CALLABLE_KEY,
    label: 'Cannot be rung as a call yet',
    labelKey: 'server:fields.doorbellCall_notCallable.label',
    variant: 'warning',
    // Names are data: they are shown as they are, in no language.
    content: names.join(', '),
  }
}

/**
 * The phones registered for calls only (D1337), named above the list: a `notification` entry, or
 * the notification half of `both`, never reaches them. `null` when there is none.
 */
function callsOnlyField(options: DoorbellCallOptions): ConfigField | null {
  const names = options.candidates
    .filter((candidate) => candidate.callsOnly === true)
    .map((candidate) => candidate.label)
  if (names.length === 0) return null
  return {
    type: 'info',
    key: CALLS_ONLY_KEY,
    label: 'Registered for calls only: "Notification" does not reach them',
    labelKey: 'server:fields.doorbellCall_callsOnly.label',
    variant: 'info',
    // Names are data: they are shown as they are, in no language.
    content: names.join(', '),
  }
}

/** The list as a section of the device page; `null` when the doorbell has no camera to open. */
export function buildDoorbellCallConfigSchema(options: DoorbellCallOptions): ConfigUISchema | null {
  if (!options.supported) return null
  const hints = [notCallableField(options), callsOnlyField(options)].filter(
    (field) => field !== null,
  )
  return {
    sections: [
      {
        id: 'doorbell-call',
        tab: 'general',
        title: 'Ring on phones',
        titleKey: 'server:doorbellCallConfig.s_doorbell-call.title',
        description:
          'Who a press of this doorbell reaches. A call rings the phone like a phone call; a notification is the ordinary one. An empty list reaches nobody. A phone can be rung as a call once its app has registered for calls: until then "Call" does not reach it. "Notification" reaches a phone that gets notifications; a phone registered for calls only never gets one.',
        descriptionKey: 'server:doorbellCallConfig.s_doorbell-call.description',
        fields: [
          ...hints,
          {
            type: 'editable-array',
            key: ENTRIES_KEY,
            label: 'People and phones',
            labelKey: 'server:fields.doorbellCall_entries.label',
            maxRows: DOORBELL_CALL_MAX_ENTRIES,
            defaultItem: { mode: DOORBELL_CALL_DEFAULT_MODE },
            default: options.entries.map((entry) => ({
              id: entry.recipient,
              ...entry,
            })),
            itemFields: [
              {
                type: 'select',
                key: 'recipient',
                label: 'Who',
                labelKey: 'server:fields.doorbellCall_recipient.label',
                options: recipientOptions(options),
              },
              {
                type: 'select',
                key: 'mode',
                label: 'How',
                labelKey: 'server:fields.doorbellCall_mode.label',
                options: DOORBELL_CALL_MODES.map((mode) => MODE_OPTIONS[mode]),
              },
            ],
          },
        ],
      },
    ],
  }
}

function entryOf(row: unknown): DoorbellCallEntry | null {
  if (typeof row !== 'object' || row === null) return null
  const recipient = DoorbellCallRecipientSchema.safeParse('recipient' in row ? row.recipient : '')
  if (!recipient.success) return null
  const mode = DoorbellCallModeSchema.safeParse('mode' in row ? row.mode : undefined)
  return {
    recipient: recipient.data,
    mode: mode.success ? mode.data : DOORBELL_CALL_DEFAULT_MODE,
  }
}

/** A flat form patch as the `setSettings` payload; empty when the list was not touched. */
export function parseDoorbellCallFormPatch(
  patch: Record<string, unknown>,
): DoorbellCallSettingsPatch {
  const rows = patch[ENTRIES_KEY]
  if (!Array.isArray(rows)) return {}
  const byRecipient = new Map<string, DoorbellCallEntry>()
  for (const row of rows) {
    const entry = entryOf(row)
    if (entry !== null) byRecipient.set(entry.recipient, entry)
  }
  return { entries: [...byRecipient.values()] }
}
