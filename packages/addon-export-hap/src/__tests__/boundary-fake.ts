/**
 * The ONE documented type boundary of the exporter's specs.
 *
 * `AddonContext`, `DeviceProxy` and `BuilderContext` are the whole generated
 * capability surface; a spec that carried all of it would assert nothing the
 * spec is about. A fake therefore implements only what the code under test
 * reads, and is handed over through this function, so the boundary is one named
 * place instead of an `as unknown as` at every call site. A member the code
 * reads and the fake lacks fails loudly (undefined), never silently.
 */
export function boundaryFake<T extends object>(partial: object): T {
  // The boundary: a partial fake stands for the full surface (see the module doc).
  return partial as T
}
