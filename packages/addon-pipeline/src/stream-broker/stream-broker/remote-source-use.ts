/**
 * Who uses a source on another node (planning#1368). WebRTC sessions and media sockets share one, and
 * demand alone does not tell: a WebRTC session that plays a clip takes none of its camera.
 */
export class RemoteSourceUse {
  /** Brokers with a consumer now. */
  private readonly demanded = new Set<string>()
  /** Brokers a media stream asked for and has not attached to yet. */
  private readonly prepared = new Set<string>()
  /** Per camera, the WebRTC sessions being opened: which broker they will use is not known yet. */
  private readonly opening = new Map<number, number>()

  constructor(
    private readonly ports: {
      readonly beingMade: (brokerId: string) => boolean
      readonly hasSession: (brokerId: string) => boolean
    },
  ) {}

  inUse(brokerId: string, deviceId: number): boolean {
    return (
      this.demanded.has(brokerId) ||
      this.prepared.has(brokerId) ||
      this.opening.has(deviceId) ||
      this.ports.beingMade(brokerId) ||
      this.ports.hasSession(brokerId)
    )
  }

  setDemand(brokerId: string, active: boolean): void {
    if (!active) {
      this.demanded.delete(brokerId)
      return
    }
    this.demanded.add(brokerId)
    this.prepared.delete(brokerId)
  }

  /** Held from here until something attaches to it, or {@link giveUp}. */
  prepare(brokerId: string): void {
    if (!this.demanded.has(brokerId)) this.prepared.add(brokerId)
  }

  giveUp(brokerId: string): void {
    this.prepared.delete(brokerId)
  }

  /** A WebRTC session of this camera is being opened. The answer ends that, once. */
  open(deviceId: number): () => void {
    this.opening.set(deviceId, (this.opening.get(deviceId) ?? 0) + 1)
    let done = false
    return () => {
      if (done) return
      done = true
      const left = (this.opening.get(deviceId) ?? 1) - 1
      if (left > 0) this.opening.set(deviceId, left)
      else this.opening.delete(deviceId)
    }
  }

  /** The broker is gone. */
  forget(brokerId: string): void {
    this.demanded.delete(brokerId)
    this.prepared.delete(brokerId)
  }
}
