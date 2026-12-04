/**
 * TargetLinkFields — the two target-form fields that read the hub: an `instance-select` (link another
 * instance of a function cap) and a discovered `select` (candidates the hub finds once the fields it
 * depends on are filled). A discovered field that cannot be asked, is still loading, found nothing, or was
 * refused (discovery is an admin read) stays a free-text input with its status line: the person can always
 * type the value.
 */
import React, { useEffect, useMemo, useState } from 'react'
import { StyleSheet, TextInput } from 'react-native'
import { SelectRow, useKitTheme } from '@dominevo/viewer-kit'
import { useNcDiscovered, useNcInstanceOptions } from './nc-api.js'
import {
  discoverReady,
  discoveryConfig,
  optionsFromCandidates,
  type NcConfigValues,
  type NcFormField,
} from './nc-target-form.js'
import { CardRow, Muted } from './NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const DISCOVER_SETTLE_MS = 500

export function InstanceSelectField({
  field,
  value,
  onChange,
}: {
  readonly field: NcFormField
  readonly value: string
  readonly onChange: (next: string) => void
}): React.JSX.Element {
  const t = useNcT()
  const instances = useNcInstanceOptions(field.functionCap ?? '', field.instanceKind)
  const rows = instances.data ?? []
  const empty = instances.loading
    ? t('app.targets.loadingOptions')
    : !field.required && field.noneLabel !== undefined
      ? field.noneLabel
      : t('app.targets.choose')
  return (
    <SelectRow<string>
      label={field.label}
      value={value}
      onChange={onChange}
      options={[
        { value: '', label: empty },
        ...(value !== '' && !rows.some((r) => r.id === value) ? [{ value, label: value }] : []),
        ...rows.map((r) => ({ value: r.id, label: r.name })),
      ]}
      last
    />
  )
}

export function DiscoveredSelectField({
  field,
  values,
  value,
  targetId,
  onChange,
}: {
  readonly field: NcFormField
  readonly values: NcConfigValues
  readonly value: string
  readonly targetId: string | undefined
  readonly onChange: (next: string) => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const ready = discoverReady(field, values)
  const config = useMemo(() => discoveryConfig(values), [values])
  const configKey = JSON.stringify(config)
  const [settledKey, setSettledKey] = useState(configKey)
  useEffect(() => {
    const timer = setTimeout(() => setSettledKey(configKey), DISCOVER_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [configKey])
  const settled = configKey === settledKey
  const asked = ready && settled
  const discovered = useNcDiscovered(
    asked ? `${field.discover?.kind}:${configKey}:${targetId ?? ''}` : null,
    {
      kind: field.discover?.kind ?? '',
      config,
      targetId,
    },
  )
  const found =
    asked && discovered.data !== undefined ? optionsFromCandidates(discovered.data, field.key) : []

  if (found.length > 0) {
    return (
      <SelectRow<string>
        label={field.label}
        value={value}
        onChange={onChange}
        options={[
          { value: '', label: t('app.targets.choose') },
          ...(value !== '' && !found.some((o) => o.value === value)
            ? [{ value, label: value }]
            : []),
          ...found,
        ]}
        last
      />
    )
  }

  const status = !ready
    ? t('app.targets.discoverNotReady')
    : !settled || discovered.loading
      ? t('app.targets.loadingOptions')
      : discovered.error !== null
        ? t('app.targets.discoverFailed', { message: discovered.error })
        : t('app.targets.discoverEmpty')
  return (
    <>
      <CardRow first>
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
          onChangeText={onChange}
          accessibilityLabel={field.label}
          placeholder={field.placeholder ?? ''}
          placeholderTextColor={colors.foregroundSubtle}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </CardRow>
      <CardRow>
        <Muted text={status} />
      </CardRow>
    </>
  )
}

const styles = StyleSheet.create({
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    fontSize: TYPOGRAPHY.size.lg,
  },
})
