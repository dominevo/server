/**
 * The dashboard schemas keep unknown keys at run time; their types must not show it. An index
 * signature on any level would let a misspelled property compile. The typecheck is the test.
 */
import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import type {
  DashboardContent,
  DashboardContentSchema,
  DashboardPage,
  DashboardSection,
  DashboardWidget,
  GridItem,
  PageLayout,
  SectionPos,
} from '../schemas/dashboard.js'

type Closed<T> = string extends keyof T ? never : 'closed'

interface ClosedLevels {
  readonly content: Closed<DashboardContent>
  readonly input: Closed<z.input<typeof DashboardContentSchema>>
  readonly page: Closed<DashboardPage>
  readonly layouts: Closed<DashboardPage['layouts']>
  readonly layout: Closed<PageLayout>
  readonly sectionPos: Closed<SectionPos>
  readonly gridItem: Closed<GridItem>
  readonly section: Closed<DashboardSection>
  readonly widget: Closed<DashboardWidget>
  readonly look: Closed<NonNullable<DashboardWidget['look']>>
  readonly tap: Closed<NonNullable<DashboardWidget['tap']>>
  readonly visible: Closed<NonNullable<DashboardWidget['visible']>>
}

const levels: ClosedLevels = {
  content: 'closed',
  input: 'closed',
  page: 'closed',
  layouts: 'closed',
  layout: 'closed',
  sectionPos: 'closed',
  gridItem: 'closed',
  section: 'closed',
  widget: 'closed',
  look: 'closed',
  tap: 'closed',
  visible: 'closed',
}

const page: DashboardPage = { id: 'pageaaaa', title: '', sections: [], layouts: {} }

// @ts-expect-error a misspelled property is not readable
const misspelled = page.layots

// @ts-expect-error an extra property is not writable
const extra: GridItem = { id: 'widgaaaa', x: 0, y: 0, w: 1, h: 1, z: 1 }

describe('the dashboard types', () => {
  it('name only the known keys', () => {
    expect(Object.values(levels)).toHaveLength(12)
    expect(misspelled).toBeUndefined()
    expect(extra.id).toBe('widgaaaa')
  })
})
