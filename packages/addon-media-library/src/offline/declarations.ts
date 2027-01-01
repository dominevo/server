/** The tables of the offline copies: what was made, who holds it, and the tickets of its files. */
import type { DbCollectionDeclaration } from '../db.js'

export const OFFLINE_COPIES = 'media-library:offline-copies'
export const OFFLINE_HOLDERS = 'media-library:offline-holders'
export const OFFLINE_TICKETS = 'media-library:offline-tickets'

const text = (name: string, notNull = false) => ({ name, type: 'TEXT' as const, notNull })
const int = (name: string, notNull = false) => ({ name, type: 'INTEGER' as const, notNull })

export const OFFLINE_DECLARATIONS: readonly DbCollectionDeclaration[] = [
  {
    collection: OFFLINE_COPIES,
    primaryKey: ['id'],
    columns: [
      text('id', true),
      text('itemId', true),
      text('parentId'),
      text('choice', true),
      { name: 'plan', type: 'JSON' },
      { name: 'subtitles', type: 'JSON' },
      int('size', true),
      int('mtimeMs', true),
      text('state', true),
      text('failure'),
      int('createdAt', true),
      int('askedAt', true),
      int('readyAt'),
    ],
  },
  {
    // Kept when a copy is dropped or gone: the phone asks about it long after.
    collection: OFFLINE_HOLDERS,
    primaryKey: ['copyId', 'userId', 'clientId'],
    columns: [
      text('copyId', true),
      text('userId', true),
      text('clientId', true),
      int('askedAt', true),
      int('droppedAt'),
    ],
    indexes: [{ name: 'offline_holders_person', columns: ['userId', 'clientId'] }],
  },
  {
    // The hash of a ticket, never the ticket.
    collection: OFFLINE_TICKETS,
    primaryKey: ['id'],
    columns: [
      text('id', true),
      text('copyId', true),
      text('itemId', true),
      text('fileId', true),
      text('userId', true),
      text('clientId', true),
      text('path'),
      int('size', true),
      int('mtimeMs', true),
      text('etag', true),
      text('contentType', true),
      int('createdAt', true),
      int('expiresAt', true),
    ],
    indexes: [{ name: 'offline_tickets_copy', columns: ['copyId'] }],
  },
]
