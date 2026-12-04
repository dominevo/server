/**
 * Bundler tree-shaking options shared by the addon builds (D1074).
 *
 * `propertyReadSideEffects: false`: a property read (`DeviceType.Cover`, `field.min`) is not
 * a side effect. With the default, an unused `const X = z.enum([DeviceType.Cover])` that the
 * bundler drops as a pure call still leaves its arguments behind as bare reads, and keeps
 * every symbol the whole statement names alive: one unused schema kept the recipe, the `when`
 * tree and the expression parser of `@dominevo/types` in an addon that never touched them.
 */
export const ADDON_TREESHAKE = { propertyReadSideEffects: false } as const
