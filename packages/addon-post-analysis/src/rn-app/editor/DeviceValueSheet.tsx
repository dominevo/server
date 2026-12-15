/**
 * The device → value picker as a phone sheet: page 1 is the device list (search, the hub's own
 * matching), a device with several matching values pushes page 2, its values, with Back in the
 * header. A single field closes on the pick; a multi field edits a draft that "Done (N)" applies and
 * closing discards. The viewer's facet rail and recents are not drawn in this build.
 */
import { useKitTheme } from '@dominevo/viewer-kit'
import React, { useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import type { DeviceSearchItem, DeviceSearchRequires, DeviceValueOption } from '@dominevo/types'
import { useNcT } from '../use-nc-t.js'
import { Check, ChevronLeft, ChevronRight } from '../ui/glyphs.js'
import { RADIUS, SPACING, TYPOGRAPHY, CONTROL } from '../nc-tokens.js'
import { PickerSheet } from '../ui/PickerSheet.js'
import { capabilityListLabel } from '../form/capability-label.js'
import {
  isPicked,
  pickedCountOfDevice,
  pickFromOption,
  pickFromRow,
  rowMode,
  toggleValue,
  valueKey,
  type PickedValue,
  type PickKind,
} from '../form/device-value-picker-model.js'
import { useDeviceValueSearch } from './device-search.js'

const UI = 'v2.deviceValuePicker'

/** What a field asks the picker for — shared by the sheet and the field. */
export interface DeviceValueAsk {
  /** The capabilities the field needs; absent = any device. */
  readonly requires?: DeviceSearchRequires
  /** A whole device, or one of its values. */
  readonly kind: PickKind
  readonly contextDeviceId?: number
  readonly fixedTypes?: readonly string[]
  readonly excludeIds?: readonly number[]
  readonly excludeTypes?: readonly string[]
  /** The recents' key (kept for the field's contract: this build remembers nothing). */
  readonly recentKey?: string
  /** A caller's extra fact for a row's second line. */
  readonly detailOf?: (item: DeviceSearchItem) => string | null
}

export interface DeviceValueSheetProps extends DeviceValueAsk {
  readonly title?: string
  /** Under the title; default (multi): how many are selected. */
  readonly subtitle?: string
  readonly multiple: boolean
  readonly value: readonly PickedValue[]
  readonly onChange: (next: readonly PickedValue[]) => void
  readonly onClose: () => void
  readonly testID?: string
}

/** Whether two selections hold the same values, in any order. */
export function sameSelection(a: readonly PickedValue[], b: readonly PickedValue[]): boolean {
  const keys = new Set(a.map(valueKey))
  return keys.size === new Set(b.map(valueKey)).size && b.every((v) => keys.has(valueKey(v)))
}

interface RowProps {
  readonly title: string
  readonly detail: string | null
  readonly selected: boolean
  readonly drill: boolean
  readonly badge: number
  readonly onPress: () => void
  readonly testID: string
}

function Row({
  title,
  detail,
  selected,
  drill,
  badge,
  onPress,
  testID,
}: RowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        minHeight: CONTROL.lg + SPACING.md,
        paddingHorizontal: SPACING.lg,
        paddingVertical: SPACING.sm,
        flexDirection: 'row',
        alignItems: 'center',
        gap: SPACING.md,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        backgroundColor: selected ? colors.primaryFill : 'transparent',
      }}
    >
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: TYPOGRAPHY.size.md }}>
          {title}
        </Text>
        {detail !== null && detail.length > 0 ? (
          <Text
            numberOfLines={1}
            style={{
              color: colors.foregroundSubtle,
              fontSize: TYPOGRAPHY.size.sm,
            }}
          >
            {detail}
          </Text>
        ) : null}
      </View>
      {badge > 0 ? (
        <Text style={{ color: colors.primary, fontSize: TYPOGRAPHY.size.sm }}>{badge}</Text>
      ) : null}
      {selected && !drill ? <Check size={16} color={colors.primary} /> : null}
      {drill ? <ChevronRight size={16} color={colors.foregroundSubtle} /> : null}
    </Pressable>
  )
}

function itemDetail(item: DeviceSearchItem, ask: DeviceValueAsk, offline: string): string {
  const extra = ask.detailOf?.(item) ?? null
  const parts = [item.location, extra, item.online === false ? offline : null]
  return parts.filter((p): p is string => p !== null && p.length > 0).join(' · ')
}

export function DeviceValueSheet({
  title,
  subtitle,
  multiple,
  value,
  onChange,
  onClose,
  testID = 'dvp-sheet',
  ...ask
}: DeviceValueSheetProps): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const [draft, setDraft] = useState<readonly PickedValue[]>(value)
  const [text, setText] = useState('')
  const [drilled, setDrilled] = useState<DeviceSearchItem | null>(null)
  const caps = ask.requires?.caps ?? []
  const base = useMemo(
    () => ({
      ...(ask.requires !== undefined ? { requires: ask.requires } : {}),
      ...(ask.contextDeviceId !== undefined ? { contextDeviceId: ask.contextDeviceId } : {}),
      ...(ask.fixedTypes !== undefined ? { filters: { types: [...ask.fixedTypes] } } : {}),
      limit: 50,
    }),
    [ask.requires, ask.contextDeviceId, ask.fixedTypes],
  )
  const browse = useDeviceValueSearch(text, base)
  const items = useMemo(
    () =>
      browse.items.filter(
        (item) =>
          !(ask.excludeIds ?? []).includes(item.id) &&
          !(ask.excludeTypes ?? []).includes(item.type),
      ),
    [browse.items, ask.excludeIds, ask.excludeTypes],
  )
  const picked = multiple ? draft : value
  const offline = t(`${UI}.offline`)

  const pick = (next: PickedValue): void => {
    if (!multiple) {
      onChange([next])
      onClose()
      return
    }
    setDraft((d) => toggleValue(d, next))
  }

  const sheetTitle =
    drilled !== null
      ? drilled.name
      : (title ??
        (caps.length > 0
          ? capabilityListLabel(caps, (key, o) => t(key, o), t(`${UI}.or`))
          : t(`${UI}.title`)))
  const apply = (): void => {
    if (multiple && !sameSelection(draft, value)) onChange(draft)
    onClose()
  }

  return (
    <PickerSheet
      title={sheetTitle}
      doneLabel={multiple ? t(`${UI}.doneCount`, { count: draft.length }) : t('v2.common.close')}
      onDone={apply}
      onClose={onClose}
      testID={testID}
      {...(subtitle !== undefined
        ? { subtitle }
        : multiple
          ? { subtitle: t(`${UI}.selectedCount`, { count: draft.length }) }
          : {})}
    >
      {drilled !== null ? (
        <View style={{ flex: 1 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('v2.common.back')}
            onPress={() => setDrilled(null)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: SPACING.sm,
              padding: SPACING.lg,
            }}
          >
            <ChevronLeft size={16} color={colors.foreground} />
            <Text style={{ color: colors.foreground, fontSize: TYPOGRAPHY.size.md }}>
              {t('v2.common.back')}
            </Text>
          </Pressable>
          {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
          <ScrollView keyboardShouldPersistTaps="handled">
            {drilled.values.map((option: DeviceValueOption) => {
              const candidate = pickFromOption(drilled, option)
              return (
                <Row
                  key={`${option.cap}|${option.path}`}
                  testID={`dvp-value-${option.cap}-${option.path}`}
                  title={option.label}
                  detail={option.reading}
                  selected={isPicked(picked, candidate)}
                  drill={false}
                  badge={0}
                  onPress={() => pick(candidate)}
                />
              )
            })}
          </ScrollView>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: SPACING.lg, paddingBottom: SPACING.sm }}>
            <TextInput
              testID="dvp-search"
              value={text}
              onChangeText={setText}
              placeholder={t(`${UI}.search`)}
              placeholderTextColor={colors.foregroundSubtle}
              autoCorrect={false}
              autoCapitalize="none"
              style={{
                minHeight: CONTROL.lg,
                paddingHorizontal: SPACING.lg,
                borderRadius: RADIUS.lg,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                color: colors.foreground,
                fontSize: TYPOGRAPHY.size.md,
              }}
            />
          </View>
          {browse.isPending ? (
            <View style={{ padding: SPACING.xl, alignItems: 'center' }}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : browse.isError ? (
            <View style={{ padding: SPACING.xl, gap: SPACING.sm }}>
              <Text style={{ color: colors.warning, fontSize: TYPOGRAPHY.size.md }}>
                {t(`${UI}.failed`)}
              </Text>
              <Pressable accessibilityRole="button" onPress={browse.retry}>
                <Text
                  style={{
                    color: colors.primary,
                    fontSize: TYPOGRAPHY.size.md,
                  }}
                >
                  {t(`${UI}.failedBody`)}
                </Text>
              </Pressable>
            </View>
          ) : (
            // scroll-inset-ok: the body of a sheet, bounded by the sheet
            <ScrollView keyboardShouldPersistTaps="handled">
              {items.length === 0 ? (
                <Text
                  style={{
                    color: colors.foregroundSubtle,
                    padding: SPACING.xl,
                    fontSize: TYPOGRAPHY.size.md,
                  }}
                >
                  {text.trim().length > 0
                    ? t(`${UI}.searchMissAny`, { query: text.trim() })
                    : t(`${UI}.emptyAny`)}
                </Text>
              ) : (
                items.map((item) => {
                  const mode = rowMode(item, ask.kind)
                  return (
                    <Row
                      key={item.id}
                      testID={`dvp-row-${String(item.id)}`}
                      title={item.name}
                      detail={itemDetail(item, ask, offline)}
                      selected={mode === 'pick' && isPicked(picked, pickFromRow(item, ask.kind))}
                      drill={mode === 'drill'}
                      badge={
                        mode === 'drill' && multiple ? pickedCountOfDevice(picked, item.id) : 0
                      }
                      onPress={() =>
                        mode === 'drill' ? setDrilled(item) : pick(pickFromRow(item, ask.kind))
                      }
                    />
                  )
                })
              )}
              {browse.hasMore ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={browse.fetchMore}
                  style={{ padding: SPACING.lg }}
                >
                  <Text
                    style={{
                      color: colors.primary,
                      fontSize: TYPOGRAPHY.size.md,
                    }}
                  >
                    {browse.isFetchingMore
                      ? '…'
                      : t('v2.nc.rules.editor.loadMore', {
                          defaultValue: 'Load more',
                        })}
                  </Text>
                </Pressable>
              ) : null}
            </ScrollView>
          )}
        </View>
      )}
    </PickerSheet>
  )
}
