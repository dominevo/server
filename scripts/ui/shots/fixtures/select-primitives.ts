/**
 * The select primitives on a harness page (`/select-primitives-preview`, not an
 * admin route): `?scene=form|table|dialog|source|kebab|multi`. The page reads
 * no data, so the area has no handlers. Invented data only.
 */
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'select-primitives',
  description: 'Select, OptionSelect, MultiSelectDropdown, KebabMenu scenes (harness page)',
  handlers: {},
})
