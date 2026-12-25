/**
 * GroupForm — the manager's form of a group (planning#1426, #1259): name, look (icon and colour) and which of the
 * person's own devices receive it. A local draft; one Save writes it, Discard returns to what the hub holds. Only a
 * manager reaches it (the hub served the row and did not refuse editing), and a new group is always the person's.
 */
import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useConfirm, useKitTheme, useNotice } from '@dominevo/viewer-kit'
import { FilterChip, SaveDiscardBar, SwatchGrid, TextField } from './kit24.js'
import { GroupAvatar } from './GroupAvatar.js'
import { useGroupWrites } from './groups-api.js'
import {
  GLYPH_ICONS,
  GROUP_GLYPHS,
  GROUP_NAME_MAX,
  canDelete,
  groupDraftOf,
  groupNameProblem,
  groupValues,
  sameDraft,
  storableColors,
  type GroupDraft,
  type GroupInstance,
  type PersonalDeviceRow,
  lookOf,
} from './groups-model.js'
import { ActionButton, Block, CardRow, Muted } from './NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { errorText } from './nc-model.js'
import { useNcT } from './use-nc-t.js'

const GLYPH_BUTTON = 44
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

export function GroupForm({
  instance,
  devices,
  onSaved,
  onDeleted,
}: {
  /** `null` creates. */
  readonly instance: GroupInstance | null
  readonly devices: readonly PersonalDeviceRow[]
  readonly onSaved: () => void
  readonly onDeleted: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const notice = useNotice()
  const confirm = useConfirm()
  const writes = useGroupWrites()
  const stored = groupDraftOf(instance, devices)
  const [draft, setDraft] = useState<GroupDraft>(stored)
  const [saving, setSaving] = useState(false)
  const [tried, setTried] = useState(false)

  const problem = groupNameProblem(draft.name)
  const dirty = !sameDraft(draft, stored)
  const swatches = storableColors(COLOR_KEYS.map((key) => ({ id: key, color: colors[key] }))).map(
    (s) => ({ id: s.id, color: s.color, label: t(`app.groups.swatch.${s.id}`) }),
  )
  const chosen = swatches.find((s) => s.color === draft.color)

  const save = async (): Promise<void> => {
    setTried(true)
    if (problem !== null) return
    setSaving(true)
    try {
      const values = groupValues(draft, instance?.formValues ?? {}, devices)
      if (instance === null) await writes.create(draft.name.trim(), values)
      else await writes.update(instance.id, draft.name.trim(), values)
      onSaved()
    } catch (err) {
      notice({ title: t('app.groups.saveFailed'), message: errorText(err) })
    } finally {
      setSaving(false)
    }
  }

  const remove = async (): Promise<void> => {
    if (instance === null) return
    const ok = await confirm({
      title: t('app.groups.deleteTitle'),
      message: t('app.groups.deleteMessage'),
      confirmLabel: t('app.groups.delete'),
      destructive: true,
    })
    if (!ok) return
    try {
      await writes.remove(instance.id)
      onDeleted()
    } catch (err) {
      notice({ title: t('app.groups.deleteFailed'), message: errorText(err) })
    }
  }

  return (
    <View style={styles.root} testID="nc-group-form">
      <TextField
        label={t('app.groups.name')}
        value={draft.name}
        maxLength={GROUP_NAME_MAX}
        onChangeText={(name) => setDraft({ ...draft, name })}
        {...(tried && problem !== null
          ? { error: t(problem === 'empty' ? 'app.groups.nameEmpty' : 'app.groups.nameLong') }
          : {})}
        testID="nc-group-name"
      />
      <Block title={t('app.groups.look')}>
        <CardRow first>
          <View style={styles.preview}>
            <GroupAvatar
              look={{
                glyph: draft.glyph,
                color: draft.color,
                imageId: lookOf(instance?.formValues ?? {}).imageId,
              }}
              name={draft.name}
              size={48}
            />
            <Text style={[styles.previewLabel, { color: colors.foregroundMuted }]}>
              {t('app.groups.preview')}
            </Text>
          </View>
        </CardRow>
        <CardRow>
          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.foregroundMuted }]}>
              {t('app.groups.glyph')}
            </Text>
            <View style={styles.glyphs}>
              {GROUP_GLYPHS.map((glyph) => {
                const on = draft.glyph === glyph
                return (
                  <Pressable
                    key={glyph}
                    onPress={() => setDraft({ ...draft, glyph: on ? null : glyph })}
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
          </View>
        </CardRow>
        <CardRow>
          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.foregroundMuted }]}>
              {t('app.groups.color')}
            </Text>
            {swatches.length === 0 ? (
              <Muted text={t('app.groups.noColors')} />
            ) : (
              <SwatchGrid
                swatches={swatches}
                selected={chosen?.id}
                onSelect={(id) =>
                  setDraft({ ...draft, color: swatches.find((s) => s.id === id)?.color ?? null })
                }
                testID="nc-group-colors"
              />
            )}
            <FilterChip
              label={t('app.groups.colorDefault')}
              active={draft.color === null}
              onPress={() => setDraft({ ...draft, color: null })}
            />
          </View>
        </CardRow>
      </Block>
      <Block title={t('app.groups.who')}>
        <CardRow first>
          <View style={styles.section}>
            <Muted text={t('app.groups.whoHint')} />
            {devices.length === 0 ? (
              <Muted text={t('app.groups.noDevices')} />
            ) : (
              <View style={styles.chips}>
                {devices.map((device) => {
                  const on = draft.devices.includes(device.deviceId)
                  return (
                    <FilterChip
                      key={device.deviceId}
                      label={device.name}
                      active={on}
                      onPress={() =>
                        setDraft({
                          ...draft,
                          devices: on
                            ? draft.devices.filter((d) => d !== device.deviceId)
                            : [...draft.devices, device.deviceId],
                        })
                      }
                    />
                  )
                })}
              </View>
            )}
          </View>
        </CardRow>
      </Block>
      {instance !== null && canDelete(instance) ? (
        <ActionButton
          label={t('app.groups.delete')}
          icon="trash"
          tone="danger"
          onPress={() => void remove()}
        />
      ) : null}
      <SaveDiscardBar
        dirty={dirty}
        saving={saving}
        message={t('app.groups.unsaved')}
        onSave={() => void save()}
        onDiscard={() => {
          setDraft(stored)
          setTried(false)
        }}
        testID="nc-group-save-bar"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  root: { gap: SPACING['2xl'] },
  preview: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xl, flex: 1 },
  previewLabel: { fontSize: TYPOGRAPHY.size.sm },
  section: { gap: SPACING.lg, flex: 1 },
  label: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  glyphs: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  glyph: {
    width: GLYPH_BUTTON,
    height: GLYPH_BUTTON,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
})
