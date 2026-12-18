/**
 * The per-device configuration of the `remote` Customize extension (D963) and
 * the layout payload of the `remote` template kind. Pure data: no runtime, no
 * node dependency, so the admin UI imports the same schemas the server checks.
 *
 * The remote is LAYOUT ONLY (planning#1340): which template draws it. What a
 * role does, the sources and the power style are the media player's command
 * map (`media-commands.ts`).
 */
import { z } from 'zod'
import { RemoteRoleSchema } from './remote-roles.js'
import { MAX_REMOTE_BINDINGS } from './media-commands.js'

export const RemoteConfigSchema = z.object({
  layoutTemplateId: z.string().min(1).nullable(),
})
export type RemoteConfig = z.infer<typeof RemoteConfigSchema>

export const EMPTY_REMOTE_CONFIG: RemoteConfig = { layoutTemplateId: null }

/**
 * What the remote last SENT and therefore guesses about a device that does not
 * report it (infrared has no feedback). Persisted next to the config so a hub
 * restart does not forget it, and never recorded in history: it is a guess, not
 * a reading. A reading from a running source always outranks it.
 */
export const RemoteAssumedStateSchema = z.object({
  power: z.object({ state: z.enum(['on', 'off']), at: z.number() }).nullable(),
  muted: z.object({ value: z.boolean(), at: z.number() }).nullable(),
  /**
   * Retired: a sent source is never a state (an infrared set cannot report its
   * input). Kept only so records written before parse; nothing writes or reads it.
   */
  source: z.object({ name: z.string(), at: z.number() }).nullable().default(null),
})
export type RemoteAssumedState = z.infer<typeof RemoteAssumedStateSchema>

export const EMPTY_REMOTE_ASSUMED_STATE: RemoteAssumedState = {
  power: null,
  muted: null,
  source: null,
}

// ── The `remote` template kind: a button grid ────────────────────────────────

export const MAX_LAYOUT_SPAN = 24
export const MAX_LAYOUT_GROUPS = 50

/**
 * Closed vocabularies the UI knows how to DRAW (D973). A layout names a shape,
 * a tone or a frame; it never carries a style. An addon that contributes a
 * component picks from these lists — it ships no UI code.
 */
export const REMOTE_BUTTON_SHAPES = ['rect', 'rounded', 'round', 'pill'] as const
export const RemoteButtonShapeSchema = z.enum(REMOTE_BUTTON_SHAPES)
export type RemoteButtonShape = z.infer<typeof RemoteButtonShapeSchema>

export const REMOTE_BUTTON_TONES = [
  'neutral',
  'accent',
  'danger',
  'red',
  'green',
  'yellow',
  'blue',
] as const
export const RemoteButtonToneSchema = z.enum(REMOTE_BUTTON_TONES)
export type RemoteButtonTone = z.infer<typeof RemoteButtonToneSchema>

export const REMOTE_GROUP_FRAMES = [
  'none',
  'panel',
  'divider',
  'dpad',
  'rocker-v',
  'rocker-h',
  'keypad',
] as const
export const RemoteGroupFrameSchema = z.enum(REMOTE_GROUP_FRAMES)
export type RemoteGroupFrame = z.infer<typeof RemoteGroupFrameSchema>

export const RemoteLayoutButtonSchema = z.object({
  id: z.string().min(1).max(40),
  /** 0-based grid position. */
  row: z.number().int().min(0).max(MAX_LAYOUT_SPAN),
  col: z.number().int().min(0).max(MAX_LAYOUT_SPAN),
  rowSpan: z.number().int().min(1).max(MAX_LAYOUT_SPAN),
  colSpan: z.number().int().min(1).max(MAX_LAYOUT_SPAN),
  icon: z.string().min(1).max(60).optional(),
  label: z.string().min(1).max(40).optional(),
  role: RemoteRoleSchema,
  /** Absent = the plain rendering every layout had before shapes existed. */
  shape: RemoteButtonShapeSchema.optional(),
  tone: RemoteButtonToneSchema.optional(),
  /**
   * Draw the label on a colour-toned key. A colour key shows only its colour
   * by default; a remote whose plastic prints letters on them (A B C D) sets it.
   */
  showLegend: z.boolean().optional(),
  /** The group this button belongs to; it must lie inside that group's rectangle. */
  groupId: z.string().min(1).max(40).optional(),
  /**
   * A `source_select` key bound to ONE source: the id of a source the media
   * player declares. The key then selects that source on a tap instead of
   * opening the picker. A reference only: how the source is reached lives in
   * the command map, never here. Absent: the key is the picker of every source.
   */
  sourceId: z.string().min(1).max(48).optional(),
})
export type RemoteLayoutButton = z.infer<typeof RemoteLayoutButtonSchema>

/**
 * A rectangle of the grid that moves as ONE thing and is drawn with a frame: a
 * titled panel, a section divider, a D-pad ring. `componentId` names the palette
 * entry it came from (informational: the layout is self-contained).
 */
export const RemoteLayoutGroupSchema = z.object({
  id: z.string().min(1).max(40),
  componentId: z.string().min(1).max(80),
  frame: RemoteGroupFrameSchema,
  row: z.number().int().min(0).max(MAX_LAYOUT_SPAN),
  col: z.number().int().min(0).max(MAX_LAYOUT_SPAN),
  rowSpan: z.number().int().min(1).max(MAX_LAYOUT_SPAN),
  colSpan: z.number().int().min(1).max(MAX_LAYOUT_SPAN),
  title: z.string().min(1).max(40).optional(),
  /**
   * How much room a divider takes: `compact` (the default) is a slim rule,
   * `normal` a full grid row. Other frames ignore it.
   */
  size: z.enum(['compact', 'normal']).optional(),
  /** Keep the title in the layout but draw only the rule. */
  hideTitle: z.boolean().optional(),
})
export type RemoteLayoutGroup = z.infer<typeof RemoteLayoutGroupSchema>

export interface LayoutRect {
  readonly row: number
  readonly col: number
  readonly rowSpan: number
  readonly colSpan: number
}

export function rectsOverlap(a: LayoutRect, b: LayoutRect): boolean {
  return (
    a.row < b.row + b.rowSpan &&
    b.row < a.row + a.rowSpan &&
    a.col < b.col + b.colSpan &&
    b.col < a.col + a.colSpan
  )
}

export function rectContains(outer: LayoutRect, inner: LayoutRect): boolean {
  return (
    inner.row >= outer.row &&
    inner.col >= outer.col &&
    inner.row + inner.rowSpan <= outer.row + outer.rowSpan &&
    inner.col + inner.colSpan <= outer.col + outer.colSpan
  )
}

interface GroupedGrid {
  readonly columns: number
  readonly rows: number
  readonly buttons: readonly RemoteLayoutButton[]
  readonly groups?: readonly RemoteLayoutGroup[] | undefined
}

/**
 * The group rules of a layout: inside the grid, no two groups overlap, a
 * member lies inside its group, a divider holds nothing, and a button that is
 * not a member never sits inside someone else's rectangle (a group moves as
 * one thing, so a stray key under it would be left behind).
 */
function refineGroups(grid: GroupedGrid, ctx: z.RefinementCtx): void {
  const groups = grid.groups ?? []
  const byId = new Map<string, RemoteLayoutGroup>()
  const fail = (message: string, path: (string | number)[]): void => {
    ctx.addIssue({ code: 'custom', message, path })
  }
  groups.forEach((group, index) => {
    if (byId.has(group.id)) fail(`group id "${group.id}" is used twice`, ['groups', index, 'id'])
    byId.set(group.id, group)
    if (group.row + group.rowSpan > grid.rows || group.col + group.colSpan > grid.columns) {
      fail(`group "${group.id}" leaves the grid`, ['groups', index])
    }
    for (let other = 0; other < index; other += 1) {
      const earlier = groups[other]
      if (earlier !== undefined && rectsOverlap(earlier, group)) {
        fail(`groups "${earlier.id}" and "${group.id}" overlap`, ['groups', index])
        return
      }
    }
  })
  grid.buttons.forEach((button, index) => {
    if (button.groupId !== undefined) {
      const group = byId.get(button.groupId)
      if (group === undefined) {
        fail(`button "${button.id}" names the unknown group "${button.groupId}"`, [
          'buttons',
          index,
          'groupId',
        ])
        return
      }
      if (group.frame === 'divider') {
        fail(`a divider group ("${group.id}") holds no buttons`, ['buttons', index, 'groupId'])
      }
      if (!rectContains(group, button)) {
        fail(`button "${button.id}" lies outside its group "${group.id}"`, ['buttons', index])
      }
      return
    }
    const foreign = groups.find((group) => rectsOverlap(group, button))
    if (foreign !== undefined) {
      fail(`button "${button.id}" lies inside group "${foreign.id}" but is not a member`, [
        'buttons',
        index,
      ])
    }
  })
}

export const RemoteLayoutPayloadSchema = z
  .object({
    columns: z.number().int().min(1).max(MAX_LAYOUT_SPAN),
    rows: z.number().int().min(1).max(MAX_LAYOUT_SPAN),
    buttons: z.array(RemoteLayoutButtonSchema).max(MAX_REMOTE_BINDINGS),
    groups: z.array(RemoteLayoutGroupSchema).max(MAX_LAYOUT_GROUPS).optional(),
  })
  .superRefine((grid, ctx) => {
    const ids = new Set<string>()
    const taken = new Map<string, string>()
    grid.buttons.forEach((button, index) => {
      if (ids.has(button.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `button id "${button.id}" is used twice`,
          path: ['buttons', index, 'id'],
        })
      }
      ids.add(button.id)
      if (button.row + button.rowSpan > grid.rows || button.col + button.colSpan > grid.columns) {
        ctx.addIssue({
          code: 'custom',
          message: `button "${button.id}" leaves the grid`,
          path: ['buttons', index],
        })
        return
      }
      for (let r = button.row; r < button.row + button.rowSpan; r += 1) {
        for (let c = button.col; c < button.col + button.colSpan; c += 1) {
          const cell = `${r}:${c}`
          const other = taken.get(cell)
          if (other !== undefined) {
            ctx.addIssue({
              code: 'custom',
              message: `buttons "${other}" and "${button.id}" overlap`,
              path: ['buttons', index],
            })
            return
          }
          taken.set(cell, button.id)
        }
      }
    })
    refineGroups(grid, ctx)
  })
export type RemoteLayoutPayload = z.infer<typeof RemoteLayoutPayloadSchema>
