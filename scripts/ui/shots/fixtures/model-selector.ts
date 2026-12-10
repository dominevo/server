/**
 * The admin-ui ModelSelector config field (`/model-selector-preview`, a harness
 * page, not an admin route): a catalog with a legacy entry, a disabled one and
 * the empty catalog. Invented data only.
 */
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'model-selector',
  description: 'Admin-ui ModelSelector: catalog, disabled and empty catalog',
  handlers: {},
})
