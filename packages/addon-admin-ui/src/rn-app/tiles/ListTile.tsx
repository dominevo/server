/** A card that lists: its title, a number at the right, and rows of a name and a value. */
import { Icon } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { GridSize } from '../../dashboards/model/layout'
import { useTileLook } from './look'
import { TitleRow, TOUCH } from './parts'
import { labelOf } from './rules'
import { TileBox } from './TileBox'
import type { TileState } from './types'

const MARK = 16

export interface ListRow {
  readonly key: string
  readonly name: string
  /** Said quietly after the name. */
  readonly place?: string
  readonly value: string
  readonly tone: 'plain' | 'warning' | 'danger'
  /** What became of the last command, beside what the row still says of its device. */
  readonly trouble?: { readonly text: string; readonly tone: 'warning' | 'danger' }
  /** Its own command. */
  /** `of`: what it acts on, where the row's name does not say it. */
  readonly action?: { readonly icon: string; readonly label: string; readonly of?: string }
}

export interface ListNote {
  readonly text: string
  /** Something is missing from what is listed. */
  readonly warns?: boolean
}

export interface ListTileData extends TileState {
  readonly size: GridSize
  readonly title: string
  readonly titleHidden: boolean
  readonly aside?: string
  readonly rows: readonly ListRow[]
  /** In the place of the rows: what is not known, or that nothing was found. */
  readonly message?: ListNote & { readonly good?: boolean }
  /** What is missing stands above the rows, the rest under them. */
  readonly notes: readonly ListNote[]
}

interface ListTileProps {
  readonly data: ListTileData
  /** Above the rows, and scrolled with them. */
  readonly picture?: ReactElement
  readonly onRow?: ((key: string) => void) | undefined
  readonly onAction?: ((key: string) => void) | undefined
  /** A press on the message, where there is something to read again or to open. */
  readonly onMessage?: (() => void) | undefined
}

function Note({ note, good }: { readonly note: ListNote; readonly good?: boolean }): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      {note.warns === true ? (
        <Icon name="triangle-alert" size={MARK} color={colors.warning} />
      ) : good === true ? (
        <Icon name="circle-check" size={MARK} color={colors.success} />
      ) : null}
      <Text style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: typography.size.sm }}>
        {note.text}
      </Text>
    </View>
  )
}

interface RowProps extends Pick<ListTileProps, 'onRow' | 'onAction'> {
  readonly row: ListRow
}

function Row({ row, onRow, onAction }: RowProps): ReactElement {
  const { colors, spacing, typography } = useTileLook()
  const inks = { plain: colors.foreground, warning: colors.warning, danger: colors.danger }
  const words = { fontSize: typography.size.md, fontWeight: typography.weight.bold }
  const { action, trouble } = row
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labelOf(row.name, row.place, row.value, trouble?.text)}
        accessibilityState={{ disabled: !onRow }}
        onPress={onRow && (() => onRow(row.key))}
        style={{ flex: 1, minWidth: 0, minHeight: TOUCH, justifyContent: 'center' }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', gap: spacing.sm }}>
            <Text numberOfLines={1} style={{ ...words, color: colors.foreground, flexShrink: 1 }}>
              {row.name}
            </Text>
            {row.place === undefined ? null : (
              <Text
                numberOfLines={1}
                style={{
                  flexShrink: 2,
                  color: colors.foregroundMuted,
                  fontSize: typography.size.md,
                }}
              >
                {row.place}
              </Text>
            )}
          </View>
          <Text numberOfLines={1} style={{ ...words, color: inks[row.tone], maxWidth: '45%' }}>
            {row.value}
          </Text>
        </View>
        {trouble === undefined ? null : (
          <Text style={{ color: inks[trouble.tone], fontSize: typography.size.sm }}>
            {trouble.text}
          </Text>
        )}
      </Pressable>
      {action === undefined || !onAction ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${action.label}: ${action.of ?? row.name}`}
          onPress={() => onAction(row.key)}
          style={{
            width: TOUCH,
            height: TOUCH,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name={action.icon} size={20} color={colors.foregroundMuted} />
        </Pressable>
      )}
    </View>
  )
}

export function ListTile(props: ListTileProps): ReactElement {
  const { data, picture, onRow, onAction, onMessage } = props
  const { spacing } = useTileLook()
  const { message } = data
  return (
    <TileBox size={data.size}>
      <View
        style={{
          flex: 1,
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.lg,
          gap: spacing.xs,
          opacity: data.stale === true ? 0.55 : 1,
        }}
      >
        {data.titleHidden ? null : (
          <View accessible accessibilityLabel={labelOf(data.title, data.aside, data.statusWord)}>
            <TitleRow title={data.title} {...(data.aside !== undefined && { note: data.aside })} />
          </View>
        )}
        {/* What is missing stands above the list: under it, a short card would hide it. */}
        {data.notes
          .filter((note) => note.warns === true)
          .map((note) => (
            <Note key={note.text} note={note} />
          ))}
        {/* scroll-inset-ok: a list bounded by its tile */}
        <ScrollView nestedScrollEnabled contentContainerStyle={{ paddingBottom: spacing.sm }}>
          {picture}
          {data.rows.map((row) => (
            <Row key={row.key} row={row} onRow={onRow} onAction={onAction} />
          ))}
          {message === undefined ? null : onMessage ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={labelOf(data.title, message.text)}
              onPress={onMessage}
              style={{ minHeight: TOUCH, justifyContent: 'center' }}
            >
              <Note note={message} good={message.good} />
            </Pressable>
          ) : (
            <View accessible accessibilityLabel={labelOf(data.title, message.text)}>
              <Note note={message} good={message.good} />
            </View>
          )}
          {data.notes
            .filter((note) => note.warns !== true)
            .map((note) => (
              <Note key={note.text} note={note} />
            ))}
        </ScrollView>
      </View>
    </TileBox>
  )
}
