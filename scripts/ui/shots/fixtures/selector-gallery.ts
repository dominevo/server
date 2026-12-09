/**
 * The Selector gallery (`/selector-gallery-preview`, a harness page, not an
 * admin route): every kind and trigger of `Selector`, closed. `?open=<id>`
 * opens one anchored to its trigger: `single`, `single-search`, `multi`,
 * `multi-tree`, `menu`, `date`, `datetime`, `loading`, `failed`. The page
 * reads no data, so the area has no handlers. Invented data only.
 */
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'selector-gallery',
  description: 'Selector gallery: single, multi, tree, menu, date, datetime, states (harness page)',
  handlers: {},
})
