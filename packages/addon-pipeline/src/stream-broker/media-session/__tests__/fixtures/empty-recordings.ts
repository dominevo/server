import type { RecordedViewer } from '../../recorded-source.js'

/** Recordings that hold nothing: a stream that asks for a position is shown a gap there. */
export const emptyRecordings = (): RecordedViewer => ({
  profiles: async () => [],
  play: ({ events }) => ({
    open: () => {},
    command: () => {
      events.gap(1_000, 2_000, undefined)
      return true
    },
    warm: () => {},
    setProfile: () => {},
    answered: () => {},
    setSound: () => {},
    hasSound: false,
    settled: () => {},
    stop: () => {},
    needsKbps: () => 0,
    close: () => ({}),
  }),
  close: () => {},
})
