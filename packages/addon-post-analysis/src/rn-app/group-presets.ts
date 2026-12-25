/**
 * group-presets — the ready looks a new group can start from (planning#1600): the hub's own catalogue
 * (`notificationGroups.presets`). Eight stand first, the rest behind "show all"; one tap fills the name, the icon and
 * the colour, and all three stay editable.
 */
import { z } from 'zod'
import type { Translate } from './i18n/index.js'
import type { PickedImage } from './group-image-api.js'
import { lookOf, type GroupDraft, type GroupLook } from './groups-model.js'

const PresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  glyph: z.string().optional(),
  color: z.string(),
  family: z.string(),
  imageUrl: z.string().optional(),
})
export type GroupPreset = z.infer<typeof PresetSchema>
export const PresetsAnswerSchema = z.object({ presets: z.array(PresetSchema) })

export const FIRST_PRESETS = 8
const FIRST_IDS = [
  'dominevo-alarm',
  'dominevo-media',
  'dominevo-system',
  'dominevo-energy',
  'dominevo-climate',
  'dominevo-automations',
  'github',
  'docker',
]
/** The house's own templates have a translated name; a service keeps the name it goes by. */
export const TRANSLATED_PRESETS = [
  'dominevo-media',
  'dominevo-admin',
  'dominevo-viewer',
  'dominevo-alarm',
  'dominevo-security',
  'dominevo-system',
  'dominevo-automations',
  'dominevo-energy',
  'dominevo-climate',
] as const

export function presetName(preset: GroupPreset, t: Translate): string {
  const own = TRANSLATED_PRESETS.find((id) => id === preset.id)
  return own === undefined ? preset.name : t(`app.groups.preset.${own}`)
}

/** The ones people reach for first, then the hub's own order. */
export function orderedPresets(presets: readonly GroupPreset[]): readonly GroupPreset[] {
  const first = FIRST_IDS.flatMap((id) => presets.find((p) => p.id === id) ?? [])
  return [...first, ...presets.filter((p) => !first.includes(p))]
}

export function presetLook(preset: GroupPreset): GroupLook {
  return lookOf({ glyph: preset.glyph, color: preset.color })
}

/** The draft after a tap. A name the person typed stays; one an earlier template gave does not. */
export function withPreset(
  draft: GroupDraft,
  preset: GroupPreset,
  name: string,
  typed: boolean,
): GroupDraft {
  const look = presetLook(preset)
  return {
    ...draft,
    name: typed && draft.name.trim() !== '' ? draft.name : name,
    glyph: look.glyph,
    color: look.color,
  }
}

export function presetImage(preset: GroupPreset): PickedImage | null {
  return preset.imageUrl === undefined ? null : { kind: 'url', url: preset.imageUrl, centred: true }
}
