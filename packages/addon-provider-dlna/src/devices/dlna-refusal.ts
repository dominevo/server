/** A request the renderer cannot be given honestly. Nothing was sent. */
export class DlnaPlayRefusedError extends Error {
  constructor(
    readonly reason: 'content-type-required' | 'not-an-address' | 'format' | 'not-connected',
    message: string,
  ) {
    super(message)
    this.name = 'DlnaPlayRefusedError'
  }
}
