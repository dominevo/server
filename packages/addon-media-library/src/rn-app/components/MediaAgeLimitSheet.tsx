/**
 * MediaAgeLimitSheet — one person's age limit: the highest age they may see, and under a limit whether
 * titles without a rating are shown too. Holds what was touched, with one Save; Close discards it.
 * What was not touched follows the hub, also while the sheet is open.
 */
import React, { useEffect, useRef, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { Icon, MenuRow, PickerSheet, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import type { MediaTitleCounts } from '@dominevo/types'
import {
  AGE_STEPS,
  agePatch,
  countsLabel,
  draftOf,
  isUnreadableLimit,
  limitLabel,
  touch,
  type AgePatch,
  type MediaAgeStep,
  type PersonAge,
} from '../media-age.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaNotice } from '../use-media-notice.js'
import { useMediaT } from '../use-media-t.js'
import { MediaPrimaryButton } from './MediaPrimaryButton.js'
import { SheetCloseButton } from './SheetCloseButton.js'

const OPTIONS: readonly (MediaAgeStep | null)[] = [null, ...AGE_STEPS]

export interface MediaAgeLimitSheetProps {
  readonly person: PersonAge
  /** Titles of the library without a rating: what the switch is about. */
  readonly unrated: MediaTitleCounts
  /** Rejects when the hub refuses. */
  readonly onSave: (patch: AgePatch) => Promise<void>
  readonly onClose: () => void
}

export function MediaAgeLimitSheet({
  person,
  unrated,
  onSave,
  onClose,
}: MediaAgeLimitSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const notice = useMediaNotice()
  const [touched, setTouched] = useState<AgePatch>({})
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const draft = draftOf(person, touched)
  const patch = agePatch(person, touched)
  const change = (next: AgePatch): void => setTouched((held) => touch(person, held, next))

  const save = async (): Promise<void> => {
    if (patch === null || saving) return
    setSaving(true)
    setFailure(null)
    try {
      await onSave(patch)
      if (open.current) onClose()
    } catch (error) {
      const text = t(isUnreadableLimit(error) ? 'media.age.chooseAgain' : 'media.age.saveFailed')
      // Closed while it was saving: the refusal is told all the same.
      if (!open.current) {
        notice({ title: text })
        return
      }
      setFailure(text)
      setSaving(false)
    }
  }

  const hint = [styles.hint, { color: colors.foregroundMuted }]
  return (
    <PickerSheet
      title={t('media.age.sheetTitle', { name: person.username })}
      testID="media-age-sheet"
      onClose={onClose}
      headerRight={<SheetCloseButton onPress={onClose} />}
    >
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView contentContainerStyle={styles.list}>
        <Text style={hint}>
          {t(person.unreadable ? 'media.age.unreadable' : 'media.age.sheetHint')}
        </Text>
        {OPTIONS.map((option) => {
          const on = draft.maxAge === option
          return (
            <MenuRow
              key={option ?? 'none'}
              testID={`media-age-option-${option ?? 'none'}`}
              label={limitLabel(t, option)}
              selected={on}
              disabled={saving}
              trailing={on ? <Icon name="check" size={18} color={colors.primary} /> : null}
              onPress={() => change({ maxAge: option })}
            />
          )
        })}
        {draft.maxAge === null || draft.maxAge === undefined ? null : (
          <ToggleRow
            label={t('media.age.showUnrated')}
            description={t('media.age.showUnratedHint', { titles: countsLabel(t, unrated) })}
            value={draft.showUnrated}
            disabled={saving}
            last
            onValueChange={(showUnrated) => change({ showUnrated })}
          />
        )}
      </ScrollView>
      <View style={styles.footer}>
        {failure === null ? null : (
          <Text style={[styles.failure, { color: colors.danger }]}>{failure}</Text>
        )}
        <View style={styles.actions}>
          <MediaPrimaryButton
            icon="check"
            label={t(saving ? 'media.age.saving' : 'media.age.save')}
            grow
            disabled={patch === null || saving}
            testID="media-age-save"
            onPress={() => void save()}
          />
        </View>
      </View>
    </PickerSheet>
  )
}

const styles = StyleSheet.create({
  list: { paddingBottom: SPACING.md },
  hint: {
    fontSize: TYPOGRAPHY.size.sm,
    paddingHorizontal: SCREEN_GUTTER,
    paddingBottom: SPACING.md,
  },
  footer: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xl,
    gap: SPACING.md,
  },
  failure: { fontSize: TYPOGRAPHY.size.sm },
  actions: { flexDirection: 'row' },
})
