/**
 * Files an earlier version put on the node under another name.
 *
 * Projectors used to keep the name they were published with, which is the same in every repository,
 * so each of them is now kept under the name of its weights. A file that is on the node already is
 * given the new name instead of being fetched again, and only when its size and sha256 are the
 * pinned ones: the old name says nothing about which model it belongs to.
 */
import { statSync } from 'node:fs'
import { link, readdir, rename } from 'node:fs/promises'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import type { ModelPlan, PlannedFile } from './model-plan.js'

export interface ModelAdoptionDeps {
  readonly nodeId: string
  readonly modelsDir: string
  readonly logger: IScopedLogger
  readonly sha256: (filePath: string) => Promise<string>
}

export class ModelAdoption {
  private readonly running = new Map<string, Promise<void>>()
  /** One model at a time: two that share a projector would both take the one file there is. */
  private tail: Promise<void> = Promise.resolve()
  /** Files already read and found to be something else: a multi-GB read is not repeated per use. */
  private readonly otherFiles = new Set<string>()

  constructor(private readonly deps: ModelAdoptionDeps) {}

  /** Never rejects: a file that cannot be taken over is fetched like any other. */
  adopt({ modelId }: ModelPlan, missing: readonly PlannedFile[]): Promise<void> {
    const running = this.running.get(modelId)
    if (running !== undefined) return running
    // Nothing to take over: a model that never had another name does not wait for one that did.
    if (!missing.some((file) => file.sha256 !== null && file.formerNames !== undefined)) {
      return Promise.resolve()
    }
    const started = this.tail
      .then(() => this.adoptAll(modelId, missing))
      .finally(() => this.running.delete(modelId))
    this.tail = started
    this.running.set(modelId, started)
    return started
  }

  private async adoptAll(modelId: string, missing: readonly PlannedFile[]): Promise<void> {
    for (const file of missing) {
      if (file.sha256 === null || file.formerNames === undefined) continue
      try {
        await this.adoptOne(modelId, file, file.formerNames)
      } catch (err) {
        this.deps.logger.warn('a model file under its former name could not be kept', {
          meta: {
            nodeId: this.deps.nodeId,
            modelId,
            file: file.filename,
            error: err instanceof Error ? err.message : String(err),
          },
        })
      }
    }
  }

  private async adoptOne(
    modelId: string,
    file: PlannedFile,
    formerNames: readonly string[],
  ): Promise<void> {
    const present = await readdir(this.deps.modelsDir).catch((): string[] => [])
    const target = path.join(this.deps.modelsDir, file.filename)
    const former = formerNames.filter((name) => present.includes(name))
    // Models of one repository share a projector: the first to be used took the former name away.
    const ofOthers = present.filter(
      (name) => name !== file.filename && formerNames.some((each) => name.endsWith(`-${each}`)),
    )
    for (const name of [...former, ...ofOthers]) {
      const source = path.join(this.deps.modelsDir, name)
      if (!(await this.isPinned(source, file))) continue
      if (former.includes(name)) await rename(source, target)
      else await link(source, target)
      this.deps.logger.info('a model file already on the node was kept under its new name', {
        meta: { nodeId: this.deps.nodeId, modelId, from: name, file: file.filename },
      })
      return
    }
  }

  private async isPinned(source: string, { sizeBytes, sha256 }: PlannedFile): Promise<boolean> {
    const found = statSync(source, { throwIfNoEntry: false })
    if (found === undefined || (sizeBytes !== null && found.size !== sizeBytes)) return false
    const seen = [source, found.size, found.mtimeMs, sha256].join('\u0000')
    if (this.otherFiles.has(seen)) return false
    if ((await this.deps.sha256(source)) === sha256) return true
    this.otherFiles.add(seen)
    return false
  }
}
