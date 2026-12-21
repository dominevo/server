/**
 * The `group` target kind a core-notifier serves: the descriptor the add flow lists, and the record
 * kinds it is stored in. A group has no secrets and no destination of its own (D634): its body is a
 * name, a switch and the `members` rows, and every member keeps its own credentials.
 */
import {
  FACE_DEFAULT_COLOR,
  NOTIFICATION_GLYPHS,
  NOTIFIER_GROUP_ADDON_ID,
  NOTIFIER_GROUP_KIND,
  type NotificationTargetRecordKind,
  notificationTargetKinds,
  type TargetKind,
  type TargetKindCaps,
} from '@dominevo/types'

/** The look is shown only when a Dominevo-app phone is a member: `hasAppMember` is derived on every read. */
const APP_MEMBER_ONLY = { field: 'hasAppMember', equals: true } as const

/** The colours offered beside the picker: the ones the presets and the default face color already use. */
const LOOK_SWATCHES = [
  FACE_DEFAULT_COLOR,
  '#17A2B8',
  '#20C997',
  '#FD7E14',
  '#E57000',
  '#6F42C1',
  '#343A40',
  '#FFFFFF',
] as const

/** The form of a group: one editable list of member rows (the full editor is a custom dialog). */
export function groupConfigSchema(): TargetKind['configSchema'] {
  return {
    sections: [
      {
        id: 'look',
        title: 'Look',
        titleKey: 'server:groupConfig.s_look.title',
        fields: [
          {
            type: 'select',
            key: 'glyph',
            label: 'Icon',
            labelKey: 'server:groupConfig.s_look.glyph.label',
            description: 'The icon an app shows for this group.',
            descriptionKey: 'server:groupConfig.s_look.glyph.description',
            options: NOTIFICATION_GLYPHS.map((glyph) => ({ value: glyph, label: glyph })),
            showWhen: APP_MEMBER_ONLY,
          },
          {
            type: 'color',
            key: 'color',
            swatches: [...LOOK_SWATCHES],
            label: 'Colour',
            labelKey: 'server:groupConfig.s_look.color.label',
            description: 'The colour an app shows for this group.',
            descriptionKey: 'server:groupConfig.s_look.color.description',
            showWhen: APP_MEMBER_ONLY,
          },
          {
            type: 'image',
            key: 'image',
            cap: 'notification-groups',
            presets: true,
            label: 'Image',
            labelKey: 'server:groupConfig.s_look.image.label',
            description: 'An image an app shows in place of the icon.',
            descriptionKey: 'server:groupConfig.s_look.image.description',
            showWhen: APP_MEMBER_ONLY,
          },
        ],
      },
      {
        id: 'members',
        title: 'Members',
        titleKey: 'server:groupConfig.s_members.title',
        fields: [
          {
            type: 'editable-array',
            key: 'members',
            label: 'Members',
            labelKey: 'server:groupConfig.s_members.members.label',
            description: 'The notifiers this group delivers to, each with its own policy.',
            descriptionKey: 'server:groupConfig.s_members.members.description',
            itemFields: [
              {
                type: 'text',
                key: 'targetId',
                label: 'Notifier',
                labelKey: 'server:groupConfig.s_members.members.targetId.label',
                required: true,
              },
              {
                type: 'boolean',
                key: 'enabled',
                label: 'Enabled',
                labelKey: 'server:groupConfig.s_members.members.enabled.label',
              },
            ],
          },
        ],
      },
    ],
  }
}

/**
 * What a group declares: every field the notification center can deliver, with generous limits, so
 * nothing is stripped before the group sees it (D1030). The group does not narrow anything itself:
 * each member is clamped to its OWN kind's caps when it is sent to.
 */
export const GROUP_CAPS: TargetKindCaps = {
  text: { title: true, body: true },
  attachments: {
    mediaTypes: ['image', 'video', 'gif', 'audio', 'icon', 'live-grant', 'controls-grant'],
    mode: 'both',
    max: 10,
  },
  actions: 10,
  actionIcons: true,
  levels: [
    { id: 'min', label: 'Minimum', ordinal: 1 },
    { id: 'low', label: 'Low', ordinal: 2 },
    { id: 'default', label: 'Default', ordinal: 3 },
    { id: 'high', label: 'High', ordinal: 4 },
    { id: 'critical', label: 'Critical', ordinal: 5, flags: { critical: true } },
  ],
  format: ['text', 'markdown', 'html'],
  clickUrl: true,
  sound: true,
  ttl: true,
  bodyMaxLen: 10_000,
}

export function groupTargetKind(): TargetKind {
  return {
    kind: NOTIFIER_GROUP_KIND,
    label: 'Group',
    icon: 'users',
    addonId: NOTIFIER_GROUP_ADDON_ID,
    configSchema: groupConfigSchema(),
    destinationKeys: [],
    supportsDiscovery: false,
    caps: GROUP_CAPS,
  }
}

export const groupRecordKinds: Readonly<Record<string, NotificationTargetRecordKind>> =
  notificationTargetKinds([groupTargetKind()])
