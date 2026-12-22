/**
 * Write one override onto the device's customization composition.
 * Other fields on the same cap stay. A convert that owned the companion
 * `unit` constant drops that constant when the convert goes away.
 */
import {
  type Composition,
  type CompositionFieldSource,
  type CompositionFieldsFeature,
  type CompositionSourceRef,
  dropFieldPaths,
  unitCompanionField,
} from '@dominevo/types'
import { featureOf, withFeature, withoutFeature } from '../customization-save'

export const SELF_VALUE_BINDING = 'v'

export function convertExpression(
  from: string,
  to: string,
  self: CompositionSourceRef,
  cap: string,
  fieldPath: string,
): CompositionFieldSource {
  return {
    kind: 'expression',
    expr: `convert(${SELF_VALUE_BINDING}, ${JSON.stringify(from)}, ${JSON.stringify(to)})`,
    bindings: {
      [SELF_VALUE_BINDING]: { kind: 'from', source: self, cap, fieldPath },
    },
  }
}

export function unitConstant(to: string): CompositionFieldSource {
  return { kind: 'expression', expr: JSON.stringify(to), bindings: {} }
}

export function compositionWithField(
  current: Composition | null,
  target: CompositionSourceRef,
  cap: string,
  fieldPath: string,
  source: CompositionFieldSource,
  dropPaths: readonly string[],
): Composition {
  const feature = featureOf(current, cap)
  const base: CompositionFieldsFeature = feature ?? { kind: 'fields', cap, fields: {} }
  const next = dropFieldPaths(
    { ...base, fields: { ...base.fields, [fieldPath]: source } },
    dropPaths,
  )
  return withFeature(current, target, next)
}

/** Paths to drop when a convert-unit entry is replaced or removed. */
export function convertCompanionDrop(
  feature: CompositionFieldsFeature | null,
  cap: string,
  fieldPath: string,
  to: string,
): readonly string[] {
  const companion = unitCompanionField(cap, fieldPath)
  if (companion === null || feature === null) return []
  const stored = feature.fields[companion]
  if (
    stored?.kind === 'expression' &&
    stored.expr === JSON.stringify(to) &&
    companion !== fieldPath
  ) {
    return [companion]
  }
  return []
}

export function compositionWithoutFields(
  current: Composition,
  target: CompositionSourceRef,
  cap: string,
  paths: readonly string[],
): Composition | null {
  const feature = featureOf(current, cap)
  if (feature === null) return current
  const next = dropFieldPaths(feature, paths)
  // A built cap's commands and items are not fields: the feature stays while it serves any.
  const serves = feature.commands !== undefined || feature.items !== undefined
  if (Object.keys(next.fields).length === 0 && !serves) return withoutFeature(current, cap)
  return withFeature(current, target, next)
}
