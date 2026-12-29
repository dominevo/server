/** One change of a person's accounts at a time, in the order they were asked for. */
export class PersonTurns {
  private readonly last = new Map<string, Promise<void>>()

  take<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const done = (this.last.get(userId) ?? Promise.resolve()).then(work)
    const settled = done.then(
      () => undefined,
      () => undefined,
    )
    this.last.set(userId, settled)
    void settled.then(() => {
      if (this.last.get(userId) === settled) this.last.delete(userId)
    })
    return done
  }
}
