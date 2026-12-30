import { errMsg, type IScopedLogger } from '@dominevo/types'
import type { TalkDesk, TalkEndWord } from '../media-session/index.js'
import type { TalkEndReason, TalkSessions } from './talk-sessions.js'

/** A camera whose capabilities do not answer by then opens without the offer to talk. */
const CAN_TALK_MAX_MS = 2_000

/** What the live protocol needs of the talk plane. */
export interface TalkForStreams {
  /** `null` while the talk plane is not served. */
  readonly sessions: () => Pick<TalkSessions, 'attach'> | null
  readonly hasIntercom: (camera: number) => Promise<boolean>
}

function wordOf(reason: TalkEndReason): TalkEndWord {
  switch (reason) {
    case 'idle':
      return 'silence'
    case 'hard-stop':
      return 'time-limit'
    case 'deleted':
    case 'not-renewed':
      return 'session-gone'
    case 'stopped':
    case 'access-changed':
      return reason
    default:
      return 'failed'
  }
}

/**
 * The talk sessions of ONE login, for the streams of a connection of it (planning#1368).
 * @param owner the hub's key of that login
 */
export function createTalkDesk(
  { sessions, hasIntercom }: TalkForStreams,
  owner: string,
  logger: IScopedLogger,
): TalkDesk {
  return {
    canTalk: async (camera) => {
      if (sessions() === null) return false
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('no answer in time')), CAN_TALK_MAX_MS)
      })
      try {
        return await Promise.race([hasIntercom(camera), late])
      } catch (err) {
        logger.warn('media stream: it cannot be told whether the camera can be talked to', {
          tags: { deviceId: camera },
          meta: { error: errMsg(err) },
        })
        return false
      } finally {
        clearTimeout(timer)
      }
    },
    begin: (deviceId, sid, ended) => {
      const plane = sessions()
      if (plane === null) return { refused: 'talk-unsupported' }
      const feed = plane.attach({
        deviceId,
        sid,
        owner,
        ended: (reason) => ended(wordOf(reason)),
      })
      if (typeof feed === 'string') return { refused: feed }
      return {
        voice: {
          push: (frame, tooLate) => feed.push(Buffer.from(frame), tooLate),
          end: (why) => feed.end(why),
        },
      }
    },
  }
}
