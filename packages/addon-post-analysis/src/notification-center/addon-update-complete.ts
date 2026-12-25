/** A completed addon package update, as `addon.updated` states it. */
export interface AddonUpdateComplete {
  readonly packageName: string
  /**
   * The version that was running before, when the emitter could read it.
   *
   * OPTIONAL because it is genuinely unknowable on a first install and on a
   * tree the hub cannot read back, and the emitter now omits it rather than
   * filling in `'0.0.0'` — a placeholder shaped like a version is one the
   * operator cannot tell from a real one. `toVersion` stays REQUIRED: it is
   * what separates a package update from a settings save, which emits the
   * same category carrying neither.
   */
  readonly fromVersion?: string
  readonly toVersion: string
  readonly nodeId?: string
}
