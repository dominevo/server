/**
 * FormUi — the pieces the edit sheets share: a text field, a checklist row, a parameter editor shaped
 * by the CCU's description of the parameter (bool, enum, number, text).
 */
import React from 'react'
import { StyleSheet, TextInput } from 'react-native'
import { SelectRow, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import type { ConfigParam } from '../ccu/ccu-schemas.js'
import { Muted } from './CcuUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'

export function TextField({
  value,
  onChangeText,
  label,
  placeholder,
  numeric,
  disabled,
}: {
  readonly value: string
  readonly onChangeText: (text: string) => void
  readonly label: string
  readonly placeholder?: string
  readonly numeric?: boolean
  readonly disabled?: boolean
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <TextInput
      style={[
        styles.input,
        {
          color: colors.foreground,
          backgroundColor: colors.background,
          borderColor: colors.border,
        },
      ]}
      value={value}
      onChangeText={onChangeText}
      accessibilityLabel={label}
      placeholder={placeholder ?? label}
      placeholderTextColor={colors.foregroundSubtle}
      autoCorrect={false}
      editable={disabled !== true}
      {...(numeric === true ? { keyboardType: 'number-pad' as const } : {})}
    />
  )
}

export interface CheckItem {
  readonly id: string
  readonly label: string
  readonly detail?: string
  /** Shown but not tickable; the detail says why. */
  readonly disabled?: boolean
}

/** A list the operator ticks; `selected` is the full set, `onToggle` flips one id. */
export function CheckList({
  items,
  selected,
  onToggle,
}: {
  readonly items: readonly CheckItem[]
  readonly selected: readonly string[]
  readonly onToggle: (id: string) => void
}): React.JSX.Element {
  return (
    <>
      {items.map((item, index) => (
        <ToggleRow
          key={item.id}
          label={item.label}
          {...(item.detail === undefined ? {} : { description: item.detail })}
          value={selected.includes(item.id)}
          disabled={item.disabled === true}
          onValueChange={() => onToggle(item.id)}
          last={index === items.length - 1}
        />
      ))}
    </>
  )
}

/** One CCU parameter as an edit control; `edit` is the unsaved text/flag, `undefined` = untouched. */
export function ParamEditor({
  param,
  edit,
  onEdit,
}: {
  readonly param: ConfigParam
  readonly edit: string | boolean | undefined
  readonly onEdit: (value: string | boolean) => void
}): React.JSX.Element {
  const t = useCcuT()
  const label = param.unit === null ? param.parameter : `${param.parameter} (${param.unit})`
  if (param.type === 'BOOL') {
    const checked = typeof edit === 'boolean' ? edit : param.value === true
    return (
      <ToggleRow label={label} value={checked} disabled={!param.writable} onValueChange={onEdit} />
    )
  }
  if (param.type === 'ENUM' && param.valueList !== null) {
    const current =
      typeof edit === 'string' ? edit : typeof param.value === 'string' ? param.value : ''
    return (
      <SelectRow
        label={label}
        value={current}
        onChange={onEdit}
        options={[
          ...(current === '' ? [{ value: '', label: t('config.unknown') }] : []),
          ...param.valueList.map((value) => ({ value, label: value })),
        ]}
      />
    )
  }
  const numeric = param.type === 'INTEGER' || param.type === 'FLOAT'
  const current = typeof edit === 'string' ? edit : param.value === null ? '' : String(param.value)
  return (
    <>
      <Muted text={label} />
      {param.min !== null && param.max !== null ? (
        <Muted text={t('config.range', { min: param.min, max: param.max })} />
      ) : null}
      <TextField
        value={current}
        onChangeText={onEdit}
        label={label}
        numeric={numeric}
        disabled={!param.writable}
      />
    </>
  )
}

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    fontSize: TYPOGRAPHY.size.md,
  },
})
