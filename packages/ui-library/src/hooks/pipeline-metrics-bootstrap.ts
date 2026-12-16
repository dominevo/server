import { isRefusal } from '../composites/device-history/history-reads'

/**
 * The one-shot seed read of `pipelineOrchestrator.getCameraMetrics`, which the
 * hub serves to administrators only. Nothing on the client knows the signed-in
 * principal's role, so the first refusal IS the answer: it is remembered for the
 * page's lifetime and no later tile asks again (the live event stream keeps
 * feeding whoever may read it). Any other failure is a miss, not a denial.
 */
export class PipelineMetricsSeed {
  private denied = false

  get isDenied(): boolean {
    return this.denied
  }

  /** Run `read` unless the hub already refused this principal; null = no seed. */
  async seed<T>(read: () => Promise<T>): Promise<T | null> {
    if (this.denied) return null
    try {
      return await read()
    } catch (err) {
      if (isRefusal(err)) this.denied = true
      return null
    }
  }
}

/** One per page: every camera tile shares the verdict. */
export const pipelineMetricsSeed: PipelineMetricsSeed = new PipelineMetricsSeed()
