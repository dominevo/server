/**
 * MediaPillBar — the filter pills of a phone list, in one row that scrolls sideways. A pill that is on
 * and out of view is brought into view when the row opens and after the pill's sheet closes; at any
 * other time the row stays where the person left it.
 */
import React, { useEffect, useRef } from 'react'
import { ScrollView, StyleSheet, View, type ScrollViewHandle } from 'react-native'
import { FilterChip, FilterChips } from '@dominevo/viewer-kit'
import { pillScroll, type PillPlace } from '../media-pill-scroll.js'
import { SCREEN_GUTTER, SPACING } from '../media-tokens.js'

export interface MediaPillBarProps {
  readonly options: readonly { readonly id: string; readonly label: string }[]
  readonly selected: readonly string[]
  /** The pill whose sheet is open. */
  readonly opened: string | null
  readonly onPress: (id: string) => void
  readonly testID: string
}

export function MediaPillBar(props: MediaPillBarProps): React.JSX.Element {
  // The single chip is host API 24; an older viewer keeps the kit's own row, which cannot be moved.
  return FilterChip === undefined ? (
    <KitRow {...props} />
  ) : (
    <PlacedRow {...props} chip={FilterChip} />
  )
}

function KitRow({ options, selected, onPress, testID }: MediaPillBarProps): React.JSX.Element {
  const change = (next: readonly string[]): void => {
    const pressed =
      next.find((id) => !selected.includes(id)) ?? selected.find((id) => !next.includes(id))
    if (pressed !== undefined) onPress(pressed)
  }
  return <FilterChips testID={testID} options={options} selected={selected} onChange={change} />
}

interface PlacedRowProps extends MediaPillBarProps {
  readonly chip: NonNullable<typeof FilterChip>
}

function PlacedRow({
  options,
  selected,
  opened,
  onPress,
  testID,
  chip: Chip,
}: PlacedRowProps): React.JSX.Element {
  const row = useRef<ScrollViewHandle | null>(null)
  const width = useRef(0)
  const offset = useRef(0)
  const places = useRef<ReadonlyMap<string, PillPlace>>(new Map())
  const settled = useRef(false)

  const reveal = (ids: readonly string[], animated: boolean): void => {
    for (const id of ids) {
      const place = places.current.get(id)
      const x = place === undefined ? null : pillScroll(place, offset.current, width.current)
      if (x === null) continue
      row.current?.scrollTo({ x, animated })
      return
    }
  }
  /** Once, when the row and every pill of it have a place. */
  const settle = (): void => {
    if (settled.current || width.current === 0) return
    if (options.some((option) => !places.current.has(option.id))) return
    settled.current = true
    reveal(selected, false)
  }

  const wasOpen = useRef<string | null>(null)
  useEffect(() => {
    const closed = opened === null ? wasOpen.current : null
    wasOpen.current = opened
    if (closed !== null && selected.includes(closed)) reveal([closed], true)
    // only the closing of a sheet moves the row, not a change of what is on
  }, [opened])

  return (
    // scroll-inset-ok: a horizontal strip of pills, not a screen scroller
    <ScrollView
      ref={row}
      horizontal
      showsHorizontalScrollIndicator={false}
      scrollEventThrottle={64}
      contentContainerStyle={styles.row}
      testID={testID}
      onScroll={(event) => {
        offset.current = event.nativeEvent.contentOffset.x
      }}
      onLayout={(event) => {
        width.current = event.nativeEvent.layout.width
        settle()
      }}
    >
      {options.map((option) => (
        <View
          key={option.id}
          testID={`${testID}-${option.id}`}
          onLayout={(event) => {
            const { x, width: wide } = event.nativeEvent.layout
            places.current = new Map(places.current).set(option.id, { x, width: wide })
            settle()
          }}
        >
          <Chip
            label={option.label}
            active={selected.includes(option.id)}
            onPress={() => onPress(option.id)}
          />
        </View>
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  // The end of the row clears the edge of the page as its start does.
  row: { gap: SPACING.md, alignItems: 'center', paddingRight: SCREEN_GUTTER },
})
