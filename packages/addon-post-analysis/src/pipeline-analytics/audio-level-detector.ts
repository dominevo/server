// ---------------------------------------------------------------------------
// audio-level-detector — pure per-device loudness-peak / heartbeat decision
// for the analytics "level" audio events. No I/O. The caller keeps one
// LevelState per device and feeds it each audio frame's dBFS.
//
// Policy ("both"): a significant peak (dbfs >= rollingMean + deviationDb)
// emits, then a cooldown == maxWait holds further peaks back — EXCEPT a frame
// louder than the last REPORTED peak by at least deviationDb, which emits and
// restarts the cooldown. Without that, a quiet peak spends the window and the
// bang three seconds later is never reported. The rate stays bounded: dBFS
// tops out at 0, so only a few frames per window can climb that far. A
// heartbeat sample emits once maxWait elapses since the last emission with
// audible audio. Frames below the silence floor never emit.
// ---------------------------------------------------------------------------

export interface LevelConfig {
  readonly windowMs: number
  readonly deviationDb: number
  readonly maxWaitMs: number
  readonly silenceFloorDbfs: number
}

export interface LevelSample {
  readonly timestampMs: number
  readonly dbfs: number
}

export interface LevelState {
  /** Rolling window of recent samples (ascending by time). */
  readonly samples: readonly LevelSample[]
  /** Timestamp of the last emitted event of any kind (peak or heartbeat), or null. */
  readonly lastEmitMs: number | null
  /** Timestamp of the last emitted peak event, or null. */
  readonly lastPeakMs: number | null
  /** Level of the last emitted peak, or null. What a louder frame must climb over inside the cooldown. */
  readonly lastPeakDbfs: number | null
}

export type LevelReason = 'peak' | 'heartbeat'

export interface LevelResult {
  readonly emit: boolean
  readonly reason: LevelReason | null
  /** Rolling mean dBFS over the window (after adding the current sample). */
  readonly mean: number
  readonly nextState: LevelState
}

export function emptyLevelState(): LevelState {
  return { samples: [], lastEmitMs: null, lastPeakMs: null, lastPeakDbfs: null }
}

export function observeLevel(
  state: LevelState,
  sample: LevelSample,
  cfg: LevelConfig,
): LevelResult {
  // Drop samples older than the window, then append the current one.
  const cutoff = sample.timestampMs - cfg.windowMs
  const kept = state.samples.filter((s) => s.timestampMs >= cutoff)
  const windowSamples = [...kept, sample]
  const mean = windowSamples.reduce((acc, s) => acc + s.dbfs, 0) / windowSamples.length

  const audible = sample.dbfs > cfg.silenceFloorDbfs
  if (!audible) {
    return {
      emit: false,
      reason: null,
      mean,
      nextState: {
        samples: windowSamples,
        lastEmitMs: state.lastEmitMs,
        lastPeakMs: state.lastPeakMs,
        lastPeakDbfs: state.lastPeakDbfs,
      },
    }
  }

  // Compare the peak against the PRIOR baseline (exclude the current frame) so a
  // lone spike isn't diluted by itself; fall back to the mean when no history.
  const priorMean = kept.length > 0 ? kept.reduce((acc, s) => acc + s.dbfs, 0) / kept.length : mean
  const isPeak = sample.dbfs >= priorMean + cfg.deviationDb

  // Peaks respect a cooldown measured from the last peak emission.
  const sincePeak =
    state.lastPeakMs === null ? Number.POSITIVE_INFINITY : sample.timestampMs - state.lastPeakMs
  const peakCooldownOk = sincePeak >= cfg.maxWaitMs

  // Heartbeats respect a cooldown measured from any prior emission (peak or heartbeat).
  const sinceLastEmit =
    state.lastEmitMs === null ? Number.POSITIVE_INFINITY : sample.timestampMs - state.lastEmitMs
  const heartbeatCooldownOk = sinceLastEmit >= cfg.maxWaitMs

  // Inside the cooldown, only a frame clearly louder than the peak already
  // reported is a new one.
  const climbsOverLastPeak =
    !peakCooldownOk &&
    state.lastPeakDbfs !== null &&
    sample.dbfs >= state.lastPeakDbfs + cfg.deviationDb

  let reason: LevelReason | null = null
  if ((isPeak && peakCooldownOk) || climbsOverLastPeak) reason = 'peak'
  else if (!isPeak && heartbeatCooldownOk) reason = 'heartbeat'

  const emit = reason !== null
  const nextLastEmitMs = emit ? sample.timestampMs : state.lastEmitMs
  const nextLastPeakMs = reason === 'peak' ? sample.timestampMs : state.lastPeakMs

  return {
    emit,
    reason,
    mean,
    nextState: {
      samples: windowSamples,
      lastEmitMs: nextLastEmitMs,
      lastPeakMs: nextLastPeakMs,
      lastPeakDbfs: reason === 'peak' ? sample.dbfs : state.lastPeakDbfs,
    },
  }
}
