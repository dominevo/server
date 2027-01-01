/** The channels each person follows in Media. Nothing of it is written at Google. */
import { type LibraryDb, parseRows, queryAll } from '../db.js'
import { FollowRowSchema, type FollowRow, YT_FOLLOWS } from './rows.js'

/** One person follows at most this many channels: each one is a read an hour. */
export const MAX_FOLLOWS_PER_PERSON = 100

export class FollowStore {
  constructor(
    private readonly db: LibraryDb,
    private readonly now: () => number,
    private readonly onInvalid: (message: string) => void,
  ) {}

  async of(userId: string): Promise<readonly FollowRow[]> {
    const rows = await queryAll(this.db, YT_FOLLOWS, 'channelId', { where: { userId } })
    return parseRows(FollowRowSchema, rows, this.onInvalid)
  }

  async all(): Promise<readonly FollowRow[]> {
    return parseRows(
      FollowRowSchema,
      await queryAll(this.db, YT_FOLLOWS, 'channelId'),
      this.onInvalid,
    )
  }

  /** `false` when the person is at the limit and does not follow it already. */
  async follow(userId: string, channelId: string): Promise<boolean> {
    const mine = await this.of(userId)
    if (mine.some((row) => row.channelId === channelId)) return true
    if (mine.length >= MAX_FOLLOWS_PER_PERSON) return false
    await this.db.upsertMany(
      YT_FOLLOWS,
      ['userId', 'channelId'],
      [{ userId, channelId, followedAt: this.now() }],
    )
    return true
  }

  async unfollow(userId: string, channelId: string): Promise<void> {
    await this.db.deleteWhere(YT_FOLLOWS, { where: { userId, channelId } })
  }

  async removePerson(userId: string): Promise<number> {
    return this.db.deleteWhere(YT_FOLLOWS, { where: { userId } })
  }
}
