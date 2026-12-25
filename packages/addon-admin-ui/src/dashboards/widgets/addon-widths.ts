/** How large a widget of an addon is: the words it declares, in columns of the page. */
import type { WidgetMetadataEntry, WidgetSize } from '@dominevo/ui-library'
import type { GridSize, WidthLimits } from '../model/layout'

const COLUMNS: Readonly<Record<WidgetSize, number>> = { xs: 2, sm: 4, md: 6, lg: 8, xl: 12 }

type DeclaredSizes = Pick<WidgetMetadataEntry, 'defaultSize' | 'allowedSizes' | 'defaultRows'>

/** The word and the columns are one thing: `defaultColumns` may say another, and is not read. */
export const addonDefaultSize = ({ defaultSize, defaultRows }: DeclaredSizes): GridSize => ({
  w: COLUMNS[defaultSize],
  h: defaultRows,
})

/** From the smallest to the largest it accepts; the size it starts at is always one of them. */
export function addonWidths({ defaultSize, allowedSizes }: DeclaredSizes): WidthLimits {
  const columns = [defaultSize, ...allowedSizes].map((size) => COLUMNS[size])
  return { min: Math.min(...columns), max: Math.max(...columns) }
}
