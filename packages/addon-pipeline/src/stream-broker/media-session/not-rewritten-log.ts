import type { IScopedLogger } from '@dominevo/types'

/**
 * A camera whose sequence set cannot be made to say "no reordering" plays with some extra delay.
 * Said once per camera and process, not at every view and keyframe.
 */
export class NotRewrittenLog {
  private readonly named = new Set<number>()

  constructor(private readonly logger: IScopedLogger) {}

  note(deviceId: number, reason: string): void {
    if (this.named.has(deviceId)) return
    this.named.add(deviceId)
    this.logger.warn('media stream: the parameter set of the camera is sent as it is', {
      tags: { deviceId },
      meta: { reason },
    })
  }
}
