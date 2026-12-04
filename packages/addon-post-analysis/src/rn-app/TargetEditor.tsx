/**
 * TargetEditor — create or edit one of the person's own notifiers. Every input comes from the kind's own
 * config schema (`nc-target-form`), there is no per-kind code. A local draft, one Save, Discard restores
 * the saved values; the hub validates and its refusal is shown verbatim. Secrets are blank on edit and sent
 * again only when re-typed.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import { SelectRow, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import {
  buildInitialConfig,
  configFromStored,
  missingFields,
  parseConfigSchema,
  serializeConfig,
  type NcConfigValues,
  type NcFormField,
  type NcTargetKind,
} from './nc-target-form.js'
import { errorText, type NcTargetInstance } from './nc-model.js'
import type { NcTargetWrites } from './nc-target-writes.js'
import { ActionButton, Block, CardRow, Muted } from './NcUi.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { DiscoveredSelectField, InstanceSelectField } from './TargetLinkFields.js'
import { SheetFrame } from './SheetFrame.js'
import { useNcT } from './use-nc-t.js'

export function TargetEditor({
  kinds,
  target,
  writes,
  onClose,
  onSaved,
}: {
  readonly kinds: readonly NcTargetKind[]
  /** `null` = a new notifier. */
  readonly target: NcTargetInstance | null
  readonly writes: NcTargetWrites
  readonly onClose: () => void
  readonly onSaved: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const [kindKey, setKindKey] = useState<string>(target?.kind ?? kinds[0]?.kind ?? '')
  const kind = kinds.find((k) => k.kind === kindKey) ?? null
  const fields = useMemo(() => (kind === null ? [] : parseConfigSchema(kind.configSchema)), [kind])
  const saved = useMemo<NcConfigValues>(() => {
    if (kind === null) return {}
    return target === null ? buildInitialConfig(kind) : configFromStored(kind, target.formValues)
  }, [kind, target])
  const savedName = target?.name ?? kind?.label ?? ''
  const [name, setName] = useState(savedName)
  const [values, setValues] = useState<NcConfigValues>(saved)
  const [invalid, setInvalid] = useState<readonly string[]>([])
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const dirty =
    name !== savedName || fields.some((f) => String(values[f.key]) !== String(saved[f.key]))

  const pickKind = (next: string): void => {
    const nextKind = kinds.find((k) => k.kind === next)
    setKindKey(next)
    setName(nextKind?.label ?? '')
    setValues(nextKind === undefined ? {} : buildInitialConfig(nextKind))
    setInvalid([])
  }
  const setValue = (key: string, next: unknown): void => setValues({ ...values, [key]: next })

  const save = async (): Promise<void> => {
    if (kind === null) return
    const trimmed = name.trim()
    const missing = [
      ...missingFields(kind, values, target !== null),
      ...(trimmed === '' ? ['__name__'] : []),
    ]
    setInvalid(missing)
    if (missing.length > 0) return
    setBusy(true)
    setFailure(null)
    try {
      await writes.save({
        existing: target,
        name: trimmed,
        kind: kind.kind,
        enabled: target?.enabled !== false,
        config: serializeConfig(kind, values),
      })
      onSaved()
    } catch (err) {
      setFailure(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const input = (field: NcFormField): React.JSX.Element => {
    const bad = invalid.includes(field.key)
    const raw = values[field.key]
    if (field.type === 'boolean') {
      return (
        <ToggleRow
          key={field.key}
          label={field.label}
          value={raw === true}
          onValueChange={(v) => setValue(field.key, v)}
          last
        />
      )
    }
    if (field.type === 'instance-select') {
      return (
        <InstanceSelectField
          key={field.key}
          field={field}
          value={typeof raw === 'string' ? raw : ''}
          onChange={(v) => setValue(field.key, v)}
        />
      )
    }
    if (field.type === 'select' && field.discover !== undefined) {
      return (
        <DiscoveredSelectField
          key={field.key}
          field={field}
          values={values}
          value={typeof raw === 'string' ? raw : ''}
          targetId={target?.id}
          onChange={(v) => setValue(field.key, v)}
        />
      )
    }
    if (field.type === 'select') {
      return (
        <SelectRow<string>
          key={field.key}
          label={field.label}
          value={typeof raw === 'string' ? raw : ''}
          onChange={(v) => setValue(field.key, v)}
          options={field.options.map((o) => ({ value: o.value, label: o.label }))}
          last
        />
      )
    }
    return (
      <CardRow key={field.key} first>
        <TextInput
          style={[
            styles.input,
            {
              color: colors.foreground,
              backgroundColor: colors.background,
              borderColor: bad ? colors.dangerFill : colors.border,
            },
          ]}
          value={typeof raw === 'string' ? raw : ''}
          onChangeText={(v) => setValue(field.key, v)}
          accessibilityLabel={field.label}
          placeholder={
            field.secret && target !== null
              ? t('app.targets.secretKept')
              : (field.placeholder ?? '')
          }
          placeholderTextColor={colors.foregroundSubtle}
          secureTextEntry={field.secret}
          keyboardType={field.type === 'number' ? 'number-pad' : 'default'}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </CardRow>
    )
  }

  return (
    <SheetFrame
      title={target === null ? t('app.targets.newTitle') : t('app.targets.editTitle')}
      testID="nc-target-editor"
      onClose={onClose}
    >
      {target === null ? (
        <SelectRow<string>
          label={t('app.targets.kind')}
          value={kindKey}
          onChange={pickKind}
          options={kinds.map((k) => ({ value: k.kind, label: k.label }))}
          last
        />
      ) : null}
      <Block title={t('app.targets.name')}>
        <CardRow first>
          <TextInput
            style={[
              styles.input,
              {
                color: colors.foreground,
                backgroundColor: colors.background,
                borderColor: invalid.includes('__name__') ? colors.dangerFill : colors.border,
              },
            ]}
            value={name}
            onChangeText={setName}
            accessibilityLabel={t('app.targets.name')}
            placeholderTextColor={colors.foregroundSubtle}
            autoCorrect={false}
          />
        </CardRow>
      </Block>
      {fields.map((f) => (
        <Block key={f.key} title={f.required ? `${f.label} *` : f.label}>
          {input(f)}
        </Block>
      ))}
      {invalid.length > 0 ? <Muted text={t('app.targets.required')} /> : null}
      {failure !== null ? <Muted text={failure} /> : null}
      <View style={styles.actions}>
        <ActionButton
          label={t('app.discard')}
          disabled={!dirty || busy}
          onPress={() => {
            setName(savedName)
            setValues(saved)
            setInvalid([])
          }}
        />
        <ActionButton
          label={t('app.save')}
          tone="primary"
          disabled={!dirty || busy || kind === null}
          onPress={() => {
            void save()
          }}
        />
      </View>
    </SheetFrame>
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
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: SPACING.md },
})
