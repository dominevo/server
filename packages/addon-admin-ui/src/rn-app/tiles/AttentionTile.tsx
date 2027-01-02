/**
 * What needs a hand, at the size of its tile (planning#1667): a badge, a pill, three counts, or the
 * rows that fit under their title. Nothing scrolls in it: the title opens the whole list, a row its
 * device. Plain data only, as every tile.
 */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, Text, View } from 'react-native'
import type {
  AttentionFace,
  AttentionRow,
  AttentionSection,
  AttentionTone,
} from '../../dashboards/model/attention'
import type { GridSize } from '../../dashboards/model/layout'
import { BaseTile } from './BaseTile'
import { IconCircle } from './IconCircle'
import { type TileLook, useTileLook } from './look'
import { TOUCH } from './parts'
import { labelOf } from './rules'
import { TileBox } from './TileBox'

const HEAD_ICON = 16
const COUNT_CIRCLE = 36
/** It stands in a line of a tile, which is lower than a finger. */
const CHECK = 24
const CHECK_GLYPH = 14

export interface AttentionWords {
  /** What the press on a title or on a tight tile is called. */
  readonly list: string
  /** "Mark X as replaced", by the name of the item. */
  readonly replace: (item: string) => string
}

export interface AttentionActions {
  /** The whole list, behind the title. */
  readonly onList: () => void
  readonly onDevice: (deviceId: number) => void
  /** Absent where nothing may be marked. */
  readonly onReplace?: ((row: AttentionRow) => void) | undefined
}

interface AttentionTileProps extends AttentionActions {
  readonly face: AttentionFace
  readonly size: GridSize
  readonly words: AttentionWords
}

export const toneColor = ({ colors }: TileLook, tone: AttentionTone): string =>
  tone === 'neutral' ? colors.foregroundMuted : colors[tone]

interface CheckProps {
  readonly label: string
  readonly onPress: () => void
  /** As tall as the row it is in, where that is less than a finger. */
  readonly height?: number | '100%'
}

/** The round check of "mark as replaced": a finger wide around the drawn circle. */
export function ReplaceCheck({ label, onPress, height = TOUCH }: CheckProps): ReactElement {
  const look = useTileLook()
  const { colors, radius } = look
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ width: TOUCH, height, alignItems: 'center', justifyContent: 'center' }}
    >
      <View
        style={{
          width: CHECK,
          height: CHECK,
          borderRadius: radius.pill,
          backgroundColor: colors.surfaceHover,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="check" size={CHECK_GLYPH} color={colors.foreground} />
      </View>
    </Pressable>
  )
}

interface RowProps {
  readonly row: AttentionRow
  readonly places: boolean
  readonly words: AttentionWords
  readonly onDevice: (deviceId: number) => void
  readonly onReplace?: ((row: AttentionRow) => void) | undefined
  /** Another row of the list has the check: this one keeps its room, so the values stay in one column. */
  readonly checkRoom: boolean
}

function Row({ row, places, words, onDevice, onReplace, checkRoom }: RowProps): ReactElement {
  const look = useTileLook()
  const { colors, spacing, typography } = look
  const offered = onReplace !== undefined && row.replace === 'offered' && row.item !== null
  return (
    <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labelOf(row.item?.name ?? row.name, row.value)}
        onPress={() => onDevice(row.deviceId)}
        style={{
          flex: 1,
          minWidth: 0,
          height: '100%',
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            color: colors.foreground,
            fontSize: typography.size.md,
            fontWeight: typography.weight.bold,
          }}
        >
          {row.item?.name ?? row.name}
        </Text>
        {places && (row.item !== null || row.place !== null) ? (
          <Text
            numberOfLines={1}
            style={{ flexShrink: 2, color: colors.foregroundMuted, fontSize: typography.size.sm }}
          >
            {row.item !== null ? row.name : row.place}
          </Text>
        ) : null}
        <View style={{ flex: 1 }} />
        <Text
          testID="attention-value"
          numberOfLines={1}
          style={{
            // The name gives way, never the value.
            flexShrink: 0,
            color: toneColor(look, row.tone),
            fontSize: typography.size.md,
            fontWeight: typography.weight.bold,
          }}
        >
          {row.value}
        </Text>
      </Pressable>
      {offered && row.item !== null ? (
        <ReplaceCheck
          label={words.replace(row.item.name)}
          onPress={() => onReplace(row)}
          height="100%"
        />
      ) : checkRoom ? (
        <View testID="attention-check-room" style={{ width: TOUCH }} />
      ) : null}
    </View>
  )
}

/** The rows of a section, `columns` to a line. */
const linesOf = (rows: readonly AttentionRow[], columns: number): readonly AttentionRow[][] =>
  rows.reduce<AttentionRow[][]>((lines, row, i) => {
    if (i % columns === 0) lines.push([row])
    else lines[lines.length - 1]?.push(row)
    return lines
  }, [])

interface SectionProps extends AttentionActions {
  readonly section: AttentionSection
  readonly face: Extract<AttentionFace, { readonly form: 'list' }>
  readonly words: AttentionWords
}

function Section({ section, face, words, onList, onDevice, onReplace }: SectionProps) {
  const look = useTileLook()
  const { colors, spacing, typography } = look
  const lines = linesOf(section.rows, face.columns)
  const ink = toneColor(look, section.tone)
  const checks =
    face.actions && onReplace !== undefined && section.rows.some((row) => row.replace === 'offered')
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labelOf(labelOf(section.title, section.count), words.list)}
        onPress={onList}
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          // A hairline parts a family from the one above it.
          ...(face.sections[0] !== section && {
            borderTopWidth: 1,
            borderTopColor: colors.border,
          }),
        }}
      >
        <Icon name={section.icon} size={HEAD_ICON} color={colors.foregroundMuted} />
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            color: colors.foregroundMuted,
            fontSize: typography.size.md,
            fontWeight: typography.weight.medium,
          }}
        >
          {section.title}
        </Text>
        <Text
          style={{ color: ink, fontSize: typography.size.lg, fontWeight: typography.weight.bold }}
        >
          {section.count}
        </Text>
      </Pressable>
      {lines.map((line) => (
        <View
          key={line[0]?.key}
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xl }}
        >
          {line.map((row) => (
            <Row
              key={row.key}
              row={row}
              places={face.places}
              words={words}
              onDevice={onDevice}
              onReplace={face.actions ? onReplace : undefined}
              checkRoom={checks}
            />
          ))}
          {/* A last row alone keeps its own half. */}
          {line.length < face.columns ? <View style={{ flex: 1 }} /> : null}
        </View>
      ))}
      {section.message !== null && section.rows.length === 0 ? (
        <View
          style={{
            flex: face.sections.length === 1 ? 4 : 1,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.md,
          }}
        >
          {section.message.good ? (
            <Icon name="check" size={HEAD_ICON} color={colors.success} />
          ) : null}
          <Text
            numberOfLines={2}
            style={{
              flexShrink: 1,
              textAlign: 'center',
              color: section.message.good ? colors.success : colors.foregroundMuted,
              fontSize: typography.size.md,
              fontWeight: typography.weight.medium,
            }}
          >
            {section.message.text}
          </Text>
        </View>
      ) : null}
      {section.note !== null ? (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <Text
            numberOfLines={1}
            style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
          >
            {section.note}
          </Text>
        </View>
      ) : null}
    </>
  )
}

export function AttentionTile(props: AttentionTileProps): ReactElement {
  const { face, size, words, onList, onDevice, onReplace } = props
  const look = useTileLook()
  const { colors, spacing, typography } = look
  if (face.form !== 'counts' && face.form !== 'list') {
    const { name, line, icon, tone } = face
    return (
      <BaseTile
        // Nothing wrong is a check, whatever the family.
        data={{ size, name, line, icon: tone === 'success' ? 'check' : icon, tone, status: 'ok' }}
        opens
        onPress={onList}
        openLabel={words.list}
      />
    )
  }
  if (face.form === 'counts') {
    return (
      <TileBox size={size}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={labelOf(
            face.counts.map(({ count, label }) => `${count} ${label}`).join(', '),
            words.list,
          )}
          onPress={onList}
          style={{
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: spacing.xl,
            gap: spacing.md,
          }}
        >
          {face.counts.map(({ family, icon, count, label, tone }) => (
            <View
              key={family}
              style={{
                flex: 1,
                minWidth: 0,
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.md,
              }}
            >
              <IconCircle icon={icon} tone={tone} side={COUNT_CIRCLE} />
              <View style={{ flexShrink: 1, minWidth: 0 }}>
                <Text
                  style={{
                    color: toneColor(look, tone),
                    fontSize: typography.size.lg,
                    fontWeight: typography.weight.bold,
                  }}
                >
                  {count}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}
                >
                  {label}
                </Text>
              </View>
            </View>
          ))}
        </Pressable>
      </TileBox>
    )
  }
  return (
    <TileBox size={size}>
      <View style={{ flex: 1, paddingHorizontal: spacing.xl, paddingVertical: spacing.md }}>
        {face.sections.map((section) => (
          <Section
            key={section.family}
            section={section}
            face={face}
            words={words}
            onList={onList}
            onDevice={onDevice}
            onReplace={onReplace}
          />
        ))}
      </View>
    </TileBox>
  )
}
