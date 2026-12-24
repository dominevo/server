/** The shape of a tile choice, apart from its rules (`tile-choice.ts`) so the tile schemas can carry one. */
import { z } from 'zod'

/** The most secondary controls a tile carries. */
export const TILE_SECONDARY_MAX = 2

/** One key of a choice, as every schema that carries one bounds it. */
export const tileChoiceKeyField = z.string().min(1).max(80)

/** The stored choice. A field that is absent is automatic; `secondaryControls: []` is "none". */
export interface TileChoice {
  /** A value key: `measurement:<quantity>`, `control:<value action>` or `side:<phrase key>`. */
  readonly primaryValue?: string
  /** A control id of the toggle kind: the head of a {@link TILE_TOGGLE_GROUPS} group. */
  readonly primaryControl?: string
  /** Value action ids (steppers and modes), in order, at most {@link TILE_SECONDARY_MAX}. */
  readonly secondaryControls?: readonly string[]
}
export const TileChoiceSchema: z.ZodType<TileChoice> = z.object({
  primaryValue: tileChoiceKeyField.optional(),
  primaryControl: tileChoiceKeyField.optional(),
  secondaryControls: z.array(tileChoiceKeyField).max(TILE_SECONDARY_MAX).optional(),
})
