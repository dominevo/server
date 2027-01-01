/** The tables of the bin and of the file history; their row shapes are in `records.ts`. */
import type { DbCollectionDeclaration } from '../db.js'
import { ORIGIN_DECLARATION } from './origins.js'

export const BIN_ENTRIES = 'media-library:bin-entries'
export const BIN_FILES = 'media-library:bin-files'
export const FILE_HISTORY = 'media-library:file-history'
export const MOVES = 'media-library:moves'
export const MOVE_FILES = 'media-library:move-files'

const text = (name: string, notNull = false) => ({ name, type: 'TEXT' as const, notNull })
const int = (name: string, notNull = false) => ({ name, type: 'INTEGER' as const, notNull })
const key = text('id', true)

export const FILE_DECLARATIONS: readonly DbCollectionDeclaration[] = [
  ORIGIN_DECLARATION,
  {
    collection: BIN_ENTRIES,
    primaryKey: ['id'],
    columns: [
      key,
      text('itemId', true),
      text('title', true),
      text('kind', true),
      int('binnedAt'),
      int('keepDays'),
      int('ageMs'),
      int('agedAt'),
      text('userId', true),
      { name: 'snapshot', type: 'JSON' },
    ],
  },
  {
    collection: BIN_FILES,
    primaryKey: ['id'],
    columns: [
      key,
      text('entryId', true),
      text('name', true),
      text('fromPath', true),
      text('cataloguePath', true),
      text('binPath', true),
      int('sizeBytes', true),
      int('mtimeMs', true),
      { name: 'isVideo', type: 'BOOLEAN', notNull: true },
      text('state', true),
    ],
    indexes: [{ name: 'idx_media_bin_files_entry', columns: ['entryId'] }],
  },
  {
    collection: FILE_HISTORY,
    primaryKey: ['id'],
    columns: [
      key,
      int('at', true),
      text('userId'),
      text('operation', true),
      text('itemId'),
      text('title'),
      int('files', true),
      int('bytes', true),
      int('kept'),
    ],
    indexes: [{ name: 'idx_media_file_history_at', columns: ['at'] }],
  },
  {
    collection: MOVES,
    primaryKey: ['id'],
    columns: [
      key,
      text('itemId', true),
      text('title', true),
      text('kind', true),
      text('userId', true),
      int('at', true),
      text('state', true),
      text('reason'),
      text('target', true),
      int('filesTotal', true),
      int('filesDone', true),
      int('filesKept', true),
      int('bytesTotal', true),
      int('bytesDone', true),
      { name: 'made', type: 'JSON' },
      int('rootDevice'),
      { name: 'keptFiles', type: 'JSON' },
      text('notice'),
      int('endedAt'),
    ],
  },
  {
    collection: MOVE_FILES,
    primaryKey: ['id'],
    columns: [
      key,
      text('moveId', true),
      text('name', true),
      text('fromPath', true),
      text('toPath', true),
      text('partPath'),
      text('root', true),
      int('sizeBytes', true),
      int('mtimeMs', true),
      text('state', true),
      { name: 'origin', type: 'JSON' },
    ],
    indexes: [{ name: 'idx_media_move_files_move', columns: ['moveId'] }],
  },
]
