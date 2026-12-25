/**
 * GroupLook — how a group looks in a notification (planning#1600): its face large, with its name, and the three ways
 * to change it. The icon and the colour open under the card and belong to the form's draft; the picture has a page of
 * its own, because it is written on its own.
 */
import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { GroupAvatar } from './GroupAvatar.js'
import { GLYPH_ICONS, GROUP_GLYPHS, storableColors, type GroupDraft } from './groups-model.js'
import { FilterChip, SwatchGrid } from './kit24.js'
import { ActionButton, Block, CardRow, Muted } from './NcUi.js'
import { CONTROL, RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const FACE = 64
const COLOR_KEYS = [
  'primary',
  'success',
  'warning',
  'danger',
  'info',
  'categoryA',
  'categoryB',
  'categoryC',
] as const
/** The swatch of a colour the viewer does not offer (a template's, or one set elsewhere). */
const OWN = 'own'

export interface GroupLookProps {
  readonly draft: GroupDraft
  readonly onChange: (next: GroupDraft) => void
  /** The picture the group has at the hub. */
  readonly imageId: string | null
  readonly onImage: () => void
  /** What will happen with a picture chosen before the group exists. */
  readonly note?: string
  readonly onForget?: () => void
}

export function GroupLookBlock(props: GroupLookProps): React.JSX.Element {
  const { draft, onChange, imageId } = props
  const t = useNcT()
  const { colors } = useKitTheme()
  const [open, setOpen] = useState<'glyph' | 'color' | null>(null)
  const toggle = (which: 'glyph' | 'color'): void =>
    setOpen((now) => (now === which ? null : which))
  return (
    <Block title={t('app.groups.look')}>
      <CardRow first>
        <View style={styles.face}>
          <GroupAvatar
            look={{ glyph: draft.glyph, color: draft.color, imageId }}
            name={draft.name}
            size={FACE}
          />
          <View style={styles.words}>
            <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
              {draft.name.trim() === '' ? t('app.groups.new') : draft.name}
            </Text>
            <Muted text={t('app.groups.lookHint')} />
          </View>
        </View>
        <View style={styles.buttons}>
          <View style={styles.button}>
            <ActionButton
              dense
              label={t('app.groups.image.button')}
              icon="image"
              onPress={props.onImage}
            />
          </View>
          <View style={styles.button}>
            <ActionButton
              dense
              label={t('app.groups.glyph')}
              icon="smile"
              onPress={() => toggle('glyph')}
            />
          </View>
          <View style={styles.button}>
            <ActionButton
              dense
              label={t('app.groups.color')}
              icon="palette"
              onPress={() => toggle('color')}
            />
          </View>
        </View>
        {props.note === undefined ? null : (
          <View style={styles.note} testID="nc-group-image-note">
            <View style={styles.words}>
              <Muted text={props.note} />
            </View>
            {props.onForget === undefined ? null : (
              <ActionButton label={t('app.groups.image.remove')} onPress={props.onForget} />
            )}
          </View>
        )}
      </CardRow>
      {open === 'glyph' ? (
        <CardRow>
          <Glyphs draft={draft} onChange={onChange} />
        </CardRow>
      ) : null}
      {open === 'color' ? (
        <CardRow>
          <Colors draft={draft} onChange={onChange} />
        </CardRow>
      ) : null}
    </Block>
  )
}

type Part = Pick<GroupLookProps, 'draft' | 'onChange'>

function Glyphs({ draft, onChange }: Part): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  return (
    <View style={styles.glyphs} testID="nc-group-glyphs">
      {GROUP_GLYPHS.map((glyph) => {
        const on = draft.glyph === glyph
        return (
          <Pressable
            key={glyph}
            onPress={() => onChange({ ...draft, glyph: on ? null : glyph })}
            accessibilityRole="button"
            accessibilityLabel={t(`app.groups.glyph.${glyph}`)}
            accessibilityState={{ selected: on }}
            style={[
              styles.glyph,
              {
                backgroundColor: on ? colors.primaryFill : colors.surface,
                borderColor: on ? colors.primary : colors.border,
              },
            ]}
          >
            <Icon
              name={GLYPH_ICONS[glyph]}
              size={20}
              color={on ? colors.primaryOn : colors.foreground}
            />
          </Pressable>
        )
      })}
    </View>
  )
}

function Colors({ draft, onChange }: Part): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const offered = storableColors(COLOR_KEYS.map((key) => ({ id: key, color: colors[key] }))).map(
    (s) => ({ ...s, label: t(`app.groups.swatch.${s.id}`) }),
  )
  const isDraft = (s: { readonly color: string }): boolean =>
    s.color.toLowerCase() === draft.color?.toLowerCase()
  const swatches =
    draft.color === null || offered.some(isDraft)
      ? offered
      : [{ id: OWN, color: draft.color, label: t('app.groups.colorOwn') }, ...offered]
  return (
    <View style={styles.section}>
      {swatches.length === 0 ? (
        <Muted text={t('app.groups.noColors')} />
      ) : (
        <SwatchGrid
          swatches={swatches}
          selected={swatches.find(isDraft)?.id}
          onSelect={(id) =>
            onChange({ ...draft, color: swatches.find((s) => s.id === id)?.color ?? null })
          }
          testID="nc-group-colors"
        />
      )}
      <FilterChip
        label={t('app.groups.colorDefault')}
        active={draft.color === null}
        onPress={() => onChange({ ...draft, color: null })}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  face: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xl },
  words: { flex: 1, minWidth: 0, gap: SPACING.xs },
  name: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  buttons: { flexDirection: 'row', gap: SPACING.md, marginTop: SPACING.lg },
  button: { flex: 1, minWidth: 0 },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    marginTop: SPACING.md,
  },
  section: { gap: SPACING.lg, alignItems: 'flex-start' },
  glyphs: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  glyph: {
    width: CONTROL.lg,
    height: CONTROL.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
