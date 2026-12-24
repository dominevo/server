/**
 * The data root when nothing names one, relative to the working directory.
 *
 * In a module of its own so that code on the addon runner's import path can
 * read it without the config schema, which loads the `@dominevo/types` barrel
 * (D28, guard `check-runner-barrel-free`).
 */
export const DEFAULT_DATA_PATH = 'dominevo-data'
