/** What an operation has done to the disk so far, known even when it then throws. */
export class Tally {
  files = 0
  bytes = 0

  readonly add = (bytes: number): void => {
    this.files += 1
    this.bytes += bytes
  }
}
