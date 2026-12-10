/**
 * The hand-rolled lists on the selector core (`/selector-w4-preview`, a harness
 * page, not an admin route): the icon picker, the tag input's suggestions and
 * the compact batch-actions menu; `?open=icon|tags|batch` opens one. The tag
 * input reads the tag registry, so the area answers `tags.list`.
 */
import { defineFixtures } from './_define'
import { tagHandlers } from './_tags'

export default defineFixtures({
  area: 'selector-w4',
  description: 'Icon picker, tag input suggestions, batch-actions menu on the selector core',
  handlers: { ...tagHandlers },
})
