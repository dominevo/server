/**
 * The remaining local pickers on the selector core (`/selector-w7b-preview`, a
 * harness page, not an admin route): the training base-model list, the History
 * points select and the benchmark device picker; `?open=points|device` opens
 * one. Invented data only.
 */
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'selector-w7b',
  description: 'Training base models, History points, benchmark device picker on the selector core',
  handlers: {},
})
