/**
 * The grid of one page while it is arranged: the host's grid holds the finger, and here what it did
 * becomes an edit of the draft, in whole cells. A tap chooses a tile; no tile acts.
 */
import type { DashboardBreakpoint, DashboardPage, PageLayout } from '@dominevo/types/client'
import { useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, type ReactNode, useCallback, useMemo, useState } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import type { DraftEdit } from '../../dashboards/model/draft'
import { layoutFor } from '../../dashboards/model/derive'
import { moveWidget, resizeWidget } from '../../dashboards/model/edit-layout'
import { KitEditGrid } from '../kit-parts'
import { GRID_GAP } from '../tiles/grid'
import { AddTile } from './add/AddTile'
import { cellSteps, placePage, type Screen, TITLE_SCALE } from '../page/place'
import {
  type Arranged,
  type Box,
  boxesOf,
  canStretch,
  dropEdit,
  type Offset,
  type SizesOf,
  type Step,
  stepEdit,
  stretchEdit,
} from './arrange'
import type { ArrangedPage } from './tile-sheets'

/** What the screen around the page gives it while it is arranged. */
export interface Arranging {
  readonly selectedId: string | null
  readonly onSelect: (widgetId: string) => void
  readonly onEdit: (edit: DraftEdit) => void
  /** Opens what adds to a section; absent, nothing is offered under the sections. */
  readonly onAdd?: (sectionId: string) => void
  /** What is open over the page, drawn with what the page knows. */
  readonly over?: (page: ArrangedPage) => ReactNode
  /** What stands in the place of the tiles; nothing, and the tiles are drawn. */
  readonly instead?: (page: ArrangedPage) => ReactNode
}

interface ArrangeGridProps {
  readonly page: DashboardPage
  readonly layout: PageLayout
  readonly breakpoint: DashboardBreakpoint
  readonly columns: number
  readonly width: number
  readonly arranging: Arranging
  readonly sizesOf: SizesOf
  /** What a tile is, for a screen reader. */
  readonly labelOf: (widgetId: string) => string
  readonly renderWidget: (id: string, w: number, h: number) => ReactNode
}

/** What is held, and how far it went. */
interface Held extends Offset {
  readonly id: string
  readonly kind: Step['kind']
}

/** The page after an edit of its layout, as the draft would have it. */
function after(page: DashboardPage, edit: DraftEdit): DashboardPage {
  if (edit.type === 'move' && edit.target.kind === 'widget') {
    const { id, sectionId } = edit.target
    return moveWidget(page, edit.breakpoint, id, sectionId, edit.to)
  }
  if (edit.type === 'resize' && edit.target.kind === 'widget') {
    return resizeWidget(page, edit.breakpoint, edit.target.id, edit.rect)
  }
  return page
}

export function ArrangeGrid(props: ArrangeGridProps): ReactElement | null {
  const { page, layout, breakpoint, columns, width, arranging, sizesOf, labelOf } = props
  const { renderWidget } = props
  const { selectedId, onSelect, onEdit, onAdd } = arranging
  const { colors, typography } = useKitTheme()
  const { fontScale } = useWindowDimensions()
  const [held, setHeld] = useState<Held | null>(null)
  const titles = useMemo(
    () => new Map(page.sections.map((section) => [section.id, section.title.trim()] as const)),
    [page],
  )
  const screen = useMemo<Screen>(
    () => ({
      columns,
      width,
      fontScale,
      titled: (id) => (titles.get(id) ?? '') !== '',
      tail: onAdd !== undefined,
    }),
    [columns, width, fontScale, titles, onAdd],
  )
  const arranged = useMemo<Arranged>(
    () => ({ breakpoint, layout, placed: placePage(layout, screen), steps: cellSteps(screen) }),
    [breakpoint, layout, screen],
  )
  const { placed } = arranged
  const boxes = useMemo(() => boxesOf(placed), [placed])
  const cells = useMemo(
    () =>
      new Map(
        placed.sections.flatMap((section) => section.widgets.map((one) => [one.id, one] as const)),
      ),
    [placed],
  )
  const items = useMemo(
    () =>
      [...boxes].map(([id, box]) => ({
        id,
        label: labelOf(id),
        ...box,
        resizable: canStretch(arranged, id, sizesOf),
      })),
    [boxes, labelOf, arranged, sizesOf],
  )
  const editOf = useCallback(
    (id: string, kind: Step['kind'], offset: Offset): DraftEdit | null =>
      kind === 'move' ? dropEdit(arranged, id, offset) : stretchEdit(arranged, id, offset, sizesOf),
    [arranged, sizesOf],
  )
  // Where a release would put what is held: the draft's own rules say, not the finger.
  const ghostOf = (now: Held): Box | null => {
    const landing = editOf(now.id, now.kind, now)
    if (landing === null) return boxes.get(now.id) ?? null
    const next = layoutFor(after(page, landing), breakpoint).layout
    return boxesOf(placePage(next, screen)).get(now.id) ?? null
  }
  const ghost = held === null ? null : ghostOf(held)
  const apply = useCallback(
    (edit: DraftEdit | null): void => {
      if (edit !== null) onEdit(edit)
    },
    [onEdit],
  )
  if (!KitEditGrid) return null
  return (
    <View style={{ height: placed.height }}>
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0, pointerEvents: 'none' }}>
        {placed.sections.map((section) =>
          section.titleHeight === 0 ? null : (
            <Text
              key={section.id}
              accessibilityRole="header"
              numberOfLines={1}
              maxFontSizeMultiplier={TITLE_SCALE}
              style={{
                position: 'absolute',
                left: section.left,
                top: section.top,
                width: section.width,
                color: colors.foregroundMuted,
                fontSize: typography.size.md,
                fontWeight: typography.weight.bold,
              }}
            >
              {titles.get(section.id)}
            </Text>
          ),
        )}
      </View>
      <KitEditGrid
        testID="arrange"
        height={placed.height}
        items={items}
        selectedId={selectedId}
        ghost={ghost}
        onSelect={onSelect}
        onHover={(id, kind, offset) => setHeld(offset === null ? null : { id, kind, ...offset })}
        onDrop={(id, offset) => apply(editOf(id, 'move', offset))}
        onResize={(id, offset) => apply(editOf(id, 'resize', offset))}
        onStep={(id, step) => apply(stepEdit(arranged, id, step, sizesOf))}
        renderItem={(id) => {
          const cell = cells.get(id)
          return cell ? renderWidget(id, cell.w, cell.h) : null
        }}
      />
      {onAdd
        ? placed.sections.map((section) =>
            section.tailTop === undefined ? null : (
              <AddTile
                key={section.id}
                section={titles.get(section.id) ?? ''}
                left={section.left}
                top={section.top + section.tailTop}
                width={section.width}
                height={arranged.steps.row - GRID_GAP}
                onPress={() => onAdd(section.id)}
                testID={`add-to-${section.id}`}
              />
            ),
          )
        : null}
    </View>
  )
}
