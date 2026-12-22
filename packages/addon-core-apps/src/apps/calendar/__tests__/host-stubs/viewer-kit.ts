/** Stand-in for the host's viewer kit: the specs only need a logger. */
const noop = (): void => undefined
export const logger = { debug: noop, info: noop, warn: noop, error: noop }
