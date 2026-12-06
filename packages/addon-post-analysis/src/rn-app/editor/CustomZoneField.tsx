/**
 * CustomZoneField — the `polygonDraw` valueType widget: the personal-rule `conditions.customZones`
 * array of {@link NcMaskPolygonShape} (free polygons, normalised 0..1 to the frame). A plugin has no
 * camera snapshot to draw over (no image primitive in the host modules, no authenticated media
 * address), so the zones a rule already holds are listed and removable here, and drawing a new one
 * is the viewer app's screen. The polygons ride the normal `formToInput` serialisation.
 */
import React from 'react'
import { useKitTheme } from '@dominevo/viewer-kit'
import { Pressable, Text, View } from 'react-native'
import { useNcT } from '../use-nc-t.js'
import { Trash2 } from '../ui/glyphs.js'
import { SPACING, RADIUS, controlHitSlop, CONTROL } from '../nc-tokens.js'
import type { NcMaskPolygonShape } from '../form/nc-wire.js'

interface CustomZoneFieldProps {
  readonly value: readonly NcMaskPolygonShape[]
  readonly onChange: (next: NcMaskPolygonShape[]) => void
}

export function CustomZoneField({ value, onChange }: CustomZoneFieldProps): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const removeAt = (index: number): void => onChange(value.filter((_, i) => i !== index))
  return (
    <View style={{ gap: SPACING.md }}>
      {value.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
          {value.map((zone, index) => (
            <View
              // The zones have no id of their own: their order is their identity.
              key={index}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: SPACING.xs,
                backgroundColor: colors.surfaceHover,
                borderRadius: RADIUS.md,
                paddingVertical: SPACING.xs,
                paddingHorizontal: SPACING.sm,
              }}
            >
              <Text style={{ color: colors.foreground, fontSize: 13 }}>
                {t('v2.nc.rules.editor.customZones.zoneLabel', {
                  index: index + 1,
                  count: zone.points.length,
                })}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('v2.nc.rules.editor.customZones.remove', {
                  index: index + 1,
                })}
                onPress={() => removeAt(index)}
                hitSlop={controlHitSlop(CONTROL.sm)}
              >
                <Trash2 size={14} color={colors.danger} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <Text style={{ color: colors.foregroundSubtle, fontSize: 12, lineHeight: 16 }}>
        {t(
          value.length > 0
            ? 'v2.nc.rules.editor.customZones.drawInViewer'
            : 'v2.nc.rules.editor.customZones.emptyInPlugin',
        )}
      </Text>
    </View>
  )
}
