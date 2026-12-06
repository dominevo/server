/**
 * The areas of the property, as records with an id (planning#961).
 *
 * `areas` is ONE record kind the device manager owns; a device row carries `areaId`, an
 * area carries `parentId`. A name is unique across ALL areas (folded by `entityNameKey`),
 * which is exactly what one `NamedEntityStore` over one kind enforces. The store keeps
 * the records in memory once read.
 */
import { AreaBodySchema, type AreaBody, type RecordsAccess } from '@dominevo/types'
import { NamedEntityStore } from '../../records/named-entity-store.js'
import { deviceManagerRecordKinds } from './record-kinds.js'
import { createWriteLock, type WriteLock } from './write-lock.js'

export class AreaStore {
  /**
   * ONE lock over every area write (ensure, update, delete, and a device assignment's area
   * validation): a cycle check or a child walk is only true while nothing else moves the tree.
   * It is the OUTER lock; the store's own lock and the device meta lock nest inside it.
   */
  readonly withAreaWriteLock: WriteLock = createWriteLock()

  constructor(readonly areas: NamedEntityStore<AreaBody>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): AreaStore {
    return new AreaStore(
      new NamedEntityStore<AreaBody>('area', records.kind(deviceManagerRecordKinds.areas), (body) =>
        AreaBodySchema.parse(body),
      ),
    )
  }

  async load(): Promise<void> {
    await this.areas.load()
  }

  /** The current name of area `id`; `null` when unset or unknown. */
  nameOf(id: string | null | undefined): string | null {
    return this.areas.nameOf(id)
  }
}
