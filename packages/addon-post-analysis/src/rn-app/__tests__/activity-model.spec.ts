import { afterAll, describe, expect, it } from 'vitest'
import { NcHistoryEntrySchema } from '@dominevo/types/client'
import { NcHistoryAnswerSchema, type NcHistoryEntry } from '../nc-model.js'
import {
  ACTIVITY_FILE_KINDS,
  ACTIVITY_MAX_PAGES,
  NcActivityFilesAnswerSchema,
  NO_ACTIVITY_FILTERS,
  activityDay,
  activityDayAt,
  loadActivityDay,
  activityTopMs,
  answered,
  applyActivityFilters,
  failed,
  fileNameOf,
  fileThumbPath,
  isBell,
  joinActivity,
  withChecks,
  type ArtifactChecks,
  readFilesDay,
  readHistoryDay,
  READ_OFF,
  READ_PENDING,
  type ActivityExport,
  type ActivityFile,
  type ActivityReads,
} from '../activity-model.js'

const ABSENT_A1: ArtifactChecks = new Map([['a1', { state: 'absent' }]])

function entry(id: string, createdAt: number, extra: Partial<NcHistoryEntry> = {}): NcHistoryEntry {
  return NcHistoryEntrySchema.parse({
    id,
    ruleId: 'r1',
    ruleName: 'Front door',
    delivery: 'immediate',
    targetId: 't1',
    deviceId: 7,
    recordKind: 'object-event',
    recordId: `rec-${id}`,
    status: 'sent',
    attempts: 1,
    createdAt,
    updatedAt: createdAt,
    subject: { className: 'person', zones: [], timestamp: createdAt },
    ...extra,
  })
}

function file(id: string, capturedAt: number, extra: Partial<ActivityFile> = {}): ActivityFile {
  return {
    id,
    kind: 'event-clip',
    mediaType: 'video',
    mime: 'video/mp4',
    sizeBytes: 10,
    createdAt: capturedAt,
    capturedAt,
    deviceId: 7,
    downloadPath: `/addon/x/nc-artifact-read/${id}`,
    ...extra,
  }
}

const exportRow = (
  id: string,
  fromMs: number,
  state: ActivityExport['state'] = 'ready',
): ActivityExport => ({
  id,
  deviceId: 7,
  profile: 'main',
  fromMs,
  toMs: fromMs + 60_000,
  state,
  fileBytes: 1,
  createdAt: fromMs,
  error: null,
})

const reads = (over: Partial<ActivityReads> = {}): ActivityReads => ({
  history: [answered({ entries: [], cut: false })],
  files: [answered({ files: [], partial: false })],
  exports: READ_OFF,
  ...over,
})

describe('joinActivity', () => {
  it('joins a delivery to its files through artifactIds: one card, the files are its thumbnails', () => {
    const view = joinActivity(
      reads({
        history: [
          answered({ entries: [entry('d1', 1000, { artifactIds: ['a', 'b'] })], cut: false }),
        ],
        files: [
          answered({
            files: [file('a', 990), file('b', 995, { kind: 'event-gif', mediaType: 'gif' })],
            partial: false,
          }),
        ],
      }),
    )
    expect(view.items).toHaveLength(1)
    expect(view.items[0]?.files.map((f) => f.id)).toEqual(['a', 'b'])
    expect(view.items[0]?.fileOnly).toBe(false)
  })

  it('shows a video through its poster instead of two thumbnails', () => {
    const view = joinActivity(
      reads({
        history: [
          answered({
            entries: [entry('d1', 1000, { artifactIds: ['still', 'clip'] })],
            cut: false,
          }),
        ],
        files: [
          answered({
            files: [
              file('still', 990, { kind: 'event-still', mediaType: 'image', mime: 'image/jpeg' }),
              file('clip', 991, { posterArtifactId: 'still' }),
            ],
            partial: false,
          }),
        ],
      }),
    )
    expect(view.items[0]?.files.map((f) => f.id)).toEqual(['clip'])
  })

  it('a dispatch with no file is a bell card, and a failed one keeps its status', () => {
    const view = joinActivity(
      reads({
        history: [
          answered({
            entries: [entry('d1', 1000), entry('d2', 900, { status: 'dead', error: 'boom' })],
            cut: false,
          }),
        ],
      }),
    )
    const [first, second] = view.items
    expect(first && isBell(first)).toBe(true)
    expect(second && isBell(second)).toBe(true)
    expect(second?.status).toBe('dead')
    expect(second?.error).toBe('boom')
    expect(view.items.every((i) => !i.fileOnly)).toBe(true)
  })

  it('makes a file no delivery names its own entry, never a poster or a companion audio', () => {
    const view = joinActivity(
      reads({
        history: [
          answered({ entries: [entry('d1', 5000, { artifactIds: ['mine'] })], cut: false }),
        ],
        files: [
          answered({
            files: [
              file('mine', 4990),
              file('night', 3000, { kind: 'timelapse', title: 'Night' }),
              file('night-prev', 3000, {
                kind: 'timelapse-preview',
                mediaType: 'image',
                mime: 'image/jpeg',
              }),
              file('night', 3000, {
                kind: 'timelapse',
                title: 'Night',
                posterArtifactId: 'night-prev',
              }),
              file('clip-audio', 4000, {
                kind: 'event-audio',
                mediaType: 'audio',
                mime: 'audio/aac',
              }),
            ],
            partial: false,
          }),
        ],
      }),
    )
    expect(view.items.map((i) => i.id)).toEqual(['delivery:d1', 'file:night'])
    expect(view.items[1]).toMatchObject({ fileOnly: true, title: 'Night', atMs: 3000 })
  })

  it('never merges two entries and orders newest first, a shared instant broken by id', () => {
    const view = joinActivity(
      reads({
        history: [
          answered({ entries: [entry('a', 1000), entry('b', 1000), entry('c', 2000)], cut: false }),
        ],
        exports: answered([exportRow('x', 1500)]),
      }),
    )
    expect(view.items.map((i) => i.id)).toEqual([
      'delivery:c',
      'export:x',
      'delivery:b',
      'delivery:a',
    ])
  })

  it('joins across days: a file captured in the previous day still belongs to its delivery', () => {
    const view = joinActivity(
      reads({
        history: [
          answered({ entries: [entry('d1', 100, { artifactIds: ['a'] })], cut: false }),
          answered({ entries: [], cut: false }),
        ],
        files: [
          answered({ files: [], partial: false }),
          answered({ files: [file('a', 90)], partial: false }),
        ],
      }),
    )
    expect(view.items).toHaveLength(1)
    expect(view.items[0]?.files).toHaveLength(1)
  })

  describe('the files of a delivery, for the gallery (planning#1289)', () => {
    const still = (id: string) =>
      file(id, 990, { kind: 'event-still', mediaType: 'image', mime: 'image/jpeg' })

    it('keeps the still a clip is the poster of: the card shows the clip, the gallery shows both', () => {
      const view = joinActivity(
        reads({
          history: [
            answered({
              entries: [entry('d1', 1000, { artifactIds: ['still', 'clip'] })],
              cut: false,
            }),
          ],
          files: [
            answered({
              files: [still('still'), file('clip', 991, { posterArtifactId: 'still' })],
              partial: false,
            }),
          ],
        }),
      )
      expect(view.items[0]?.files.map((f) => f.id)).toEqual(['clip'])
      expect(view.items[0]?.attached.map((f) => f.id)).toEqual(['still', 'clip'])
    })

    it('says loading while the files are being read, never "none"', () => {
      const view = joinActivity(
        reads({
          history: [answered({ entries: [entry('d1', 1000, { artifactIds: ['a'] })], cut: false })],
          files: [READ_PENDING],
        }),
      )
      expect(view.items[0]?.filesLoad).toBe('loading')
    })

    it('says unknown when the files read failed or was never asked', () => {
      const withIds = [
        answered({ entries: [entry('d1', 1000, { artifactIds: ['a'] })], cut: false }),
      ]
      expect(
        joinActivity(reads({ history: withIds, files: [failed('boom')] })).items[0]?.filesLoad,
      ).toBe('unknown')
      expect(joinActivity(reads({ history: withIds, files: [READ_OFF] })).items[0]?.filesLoad).toBe(
        'unknown',
      )
    })

    it('says ready for a delivery that attached nothing, whatever the files read does', () => {
      const none = [answered({ entries: [entry('d1', 1000)], cut: false })]
      expect(
        joinActivity(reads({ history: none, files: [failed('boom')] })).items[0]?.filesLoad,
      ).toBe('ready')
    })

    it('a stored file the library no longer has is gone, with the kind the send recorded', () => {
      const view = joinActivity(
        reads({
          history: [
            answered({
              entries: [
                entry('d1', 1000, {
                  artifactIds: ['a1'],
                  attachments: [{ kind: 'crop', cropOf: 'face', artifactId: 'a1' }],
                }),
              ],
              cut: false,
            }),
          ],
        }),
      )
      expect(withChecks(view.items[0]!, ABSENT_A1).missingFiles).toEqual([
        { kind: 'crop', cropOf: 'face', reason: 'gone' },
      ])
    })

    it('a file the hub could not store is not stored, whatever the files read says', () => {
      const view = joinActivity(
        reads({
          history: [
            answered({
              entries: [entry('d1', 1000, { attachments: [{ kind: 'clip' }] })],
              cut: false,
            }),
          ],
          files: [failed('boom')],
        }),
      )
      expect(view.items[0]?.missingFiles).toEqual([{ kind: 'clip', reason: 'not-stored' }])
    })

    it('an id of a row written before the kinds were recorded is gone with no kind', () => {
      const view = joinActivity(
        reads({
          history: [
            answered({ entries: [entry('d1', 1000, { artifactIds: ['old'] })], cut: false }),
          ],
        }),
      )
      expect(
        withChecks(view.items[0]!, new Map([['old', { state: 'absent' }]])).missingFiles,
      ).toEqual([{ kind: undefined, reason: 'gone' }])
    })

    it('does not call a file gone while the files read has not answered', () => {
      const view = joinActivity(
        reads({
          history: [
            answered({
              entries: [
                entry('d1', 1000, {
                  artifactIds: ['a1'],
                  attachments: [{ kind: 'still', artifactId: 'a1' }],
                }),
              ],
              cut: false,
            }),
          ],
          files: [READ_PENDING],
        }),
      )
      expect(view.items[0]?.missingFiles).toEqual([])
    })

    describe('a file outside the loaded windows is confirmed by id, for the open entry only', () => {
      const recorded = reads({
        history: [
          answered({
            entries: [
              entry('d1', 1000, {
                artifactIds: ['a1', 'a2'],
                attachments: [
                  { kind: 'still', artifactId: 'a1' },
                  { kind: 'clip', artifactId: 'a2' },
                ],
              }),
              entry('d2', 900, { artifactIds: ['b1'] }),
            ],
            cut: false,
          }),
        ],
      })
      const open = (checks: ArtifactChecks) =>
        withChecks(joinActivity(recorded).items.find((i) => i.id === 'delivery:d1')!, checks)

      it('names, per entry, the ids no loaded window holds once the files reads answered', () => {
        const items = joinActivity(recorded).items
        expect(items.find((i) => i.id === 'delivery:d1')?.outside).toEqual(['a1', 'a2'])
        expect(items.find((i) => i.id === 'delivery:d2')?.outside).toEqual(['b1'])
        const pending = joinActivity({ ...recorded, files: [READ_PENDING] }).items
        expect(pending.every((i) => i.outside.length === 0)).toBe(true)
        const bad = joinActivity({ ...recorded, files: [failed('boom')] }).items
        expect(bad.every((i) => i.outside.length === 0)).toBe(true)
      })

      it('a list row is neutral before any confirmation: nothing is gone, nothing is shown', () => {
        const item = joinActivity(recorded).items.find((i) => i.id === 'delivery:d1')
        expect(item?.missingFiles).toEqual([])
        expect(item?.missingFileIds).toEqual([])
        expect(item?.attached).toEqual([])
      })

      it('an unanswered file is checking, not gone', () => {
        expect(open(new Map()).missingFiles).toEqual([
          { kind: 'still', reason: 'checking' },
          { kind: 'clip', reason: 'checking' },
        ])
      })

      it('a failed confirmation is unverified, not gone, and the found file still shows', () => {
        const item = open(
          new Map<string, import('../activity-model.js').ArtifactCheck>([
            ['a1', { state: 'found', file: still('a1') }],
            ['a2', { state: 'failed' }],
          ]),
        )
        expect(item.attached.map((f) => f.id)).toEqual(['a1'])
        expect(item.missingFiles).toEqual([{ kind: 'clip', reason: 'unverified' }])
        expect(item.missingFileIds).toEqual([])
      })

      it('only a confirmed absence is gone, and one pending id does not hide the answered ones', () => {
        const item = open(new Map([['a1', { state: 'absent' }]]))
        expect(item.missingFiles).toEqual([
          { kind: 'still', reason: 'gone' },
          { kind: 'clip', reason: 'checking' },
        ])
        expect(item.missingFileIds).toEqual(['a1'])
      })

      it('the poster of a clip is not a tile of its own, held or found', () => {
        const withPoster = reads({
          history: [
            answered({
              entries: [entry('d1', 1000, { artifactIds: ['clip', 'poster'] })],
              cut: false,
            }),
          ],
          files: [
            answered({
              files: [file('clip', 991, { posterArtifactId: 'poster' })],
              partial: false,
            }),
          ],
        })
        const base = joinActivity(withPoster).items[0]!
        expect(base.outside).toEqual([])
        expect(base.files.map((f) => f.id)).toEqual(['clip'])
        const fromCheck = reads({
          history: withPoster.history,
          files: [answered({ files: [], partial: false })],
        })
        const found = withChecks(
          joinActivity(fromCheck).items[0]!,
          new Map([
            ['clip', { state: 'found', file: file('clip', 991, { posterArtifactId: 'poster' }) }],
            ['poster', { state: 'absent' }],
          ]),
        )
        expect(found.files.map((f) => f.id)).toEqual(['clip'])
        expect(found.missingFiles).toEqual([])
      })
    })
  })

  describe('a failed read is never an empty one (D315)', () => {
    it('says empty only when every asked source answered with nothing', () => {
      expect(joinActivity(reads()).empty).toBe(true)
    })

    it('a failed files read is a failure, not an empty list, and the deliveries still show', () => {
      const view = joinActivity(
        reads({
          history: [answered({ entries: [entry('d1', 1000, { artifactIds: ['a'] })], cut: false })],
          files: [failed('boom')],
        }),
      )
      expect(view.failed).toEqual([{ source: 'files', error: 'boom' }])
      expect(view.empty).toBe(false)
      expect(view.items[0]?.filesUnknown).toBe(true)
      expect(view.items[0]?.missingFileIds).toEqual([])
    })

    it('a failed history read with nothing else is not "nothing sent"', () => {
      const view = joinActivity(reads({ history: [failed('down')] }))
      expect(view.items).toEqual([])
      expect(view.empty).toBe(false)
      expect(view.failed[0]?.source).toBe('history')
    })

    it('a pending read is not empty either', () => {
      const view = joinActivity(reads({ history: [READ_PENDING] }))
      expect(view.empty).toBe(false)
      expect(view.pending).toEqual(['history'])
    })

    it('names an id the answered files read did not return as missing', () => {
      const view = joinActivity(
        reads({
          history: [
            answered({ entries: [entry('d1', 1000, { artifactIds: ['gone'] })], cut: false }),
          ],
        }),
      )
      expect(
        withChecks(view.items[0]!, new Map([['gone', { state: 'absent' }]])).missingFileIds,
      ).toEqual(['gone'])
      expect(view.items[0]?.filesUnknown).toBe(false)
    })
  })

  it('maps an export state to a status and keeps the span', () => {
    const view = joinActivity(
      reads({
        exports: answered([
          exportRow('x', 1000, 'rendering'),
          exportRow('y', 500, 'failed'),
          exportRow('z', 100, 'expired'),
        ]),
      }),
    )
    expect(view.items.map((i) => i.status)).toEqual(['pending', 'dead', 'gone'])
    expect(view.items[0]?.endMs).toBe(61_000)
  })
})

describe('file-only cards and scope', () => {
  const lone = file('night', 3000, { kind: 'timelapse', title: 'Night' })
  const base = (over: Partial<ActivityReads> = {}): ActivityReads =>
    reads({
      history: [answered({ entries: [entry('d1', 5000, { artifactIds: ['mine'] })], cut: false })],
      files: [answered({ files: [file('mine', 4990), lone], partial: false })],
      ...over,
    })

  it("on Mine keeps only the files of the caller's own deliveries: another user's file is no card", () => {
    const view = joinActivity(base(), 'mine')
    expect(view.items.map((i) => i.id)).toEqual(['delivery:d1'])
    expect(view.items[0]?.files.map((f) => f.id)).toEqual(['mine'])
  })

  it('on Everyone keeps every file', () => {
    expect(joinActivity(base(), 'everyone').items.map((i) => i.id)).toEqual([
      'delivery:d1',
      'file:night',
    ])
  })

  it("shows no file-only card while the deliveries are failed or pending, so a delivery's files never show twice", () => {
    for (const history of [[failed('down')], [READ_PENDING]]) {
      const view = joinActivity(base({ history }), 'everyone')
      expect(view.items).toEqual([])
    }
  })
})

describe('the day readers', () => {
  const day = { fromMs: 0, toMs: 10_000 }

  it('reads history day pages with the day as the window until a short page', async () => {
    const calls: Array<Record<string, unknown>> = []
    const full = Array.from({ length: 30 }, (_, i) => entry(`e${i}`, 9000 - i))
    const result = await readHistoryDay(
      async (input) => {
        calls.push(input)
        return { entries: calls.length === 1 ? full : [entry('last', 100)] }
      },
      (raw) => NcHistoryAnswerSchema.parse(raw),
      day,
      false,
    )
    expect(calls[0]).toMatchObject({ since: 0, until: 10_000 })
    expect(calls[1]).toMatchObject({ since: 0, until: 9000 - 29, untilId: 'e29' })
    expect(result.state === 'answered' && result.data.entries).toHaveLength(31)
  })

  it('a thrown history read is failed, never an empty answer', async () => {
    const result = await readHistoryDay(
      async () => {
        throw new Error('offline')
      },
      (raw) => NcHistoryAnswerSchema.parse(raw),
      day,
      false,
    )
    expect(result).toEqual({ state: 'failed', error: expect.stringContaining('offline') })
  })

  it('a history read that never ends says it is cut', async () => {
    const full = Array.from({ length: 30 }, (_, i) => entry(`e${i}`, 9000 - i))
    let n = 0
    const result = await readHistoryDay(
      async () => ({ entries: full.map((e) => ({ ...e, id: `${e.id}-${n++}` })) }),
      (raw) => NcHistoryAnswerSchema.parse(raw),
      day,
      true,
    )
    expect(result.state === 'answered' && result.data.cut).toBe(true)
    expect(n).toBe(ACTIVITY_MAX_PAGES * 30)
  })

  it('asks every file kind over the day on capture time and pages by offset', async () => {
    const calls: Array<Record<string, unknown>> = []
    const result = await readFilesDay(
      async (input) => {
        calls.push(input)
        return { artifacts: [file(`f${calls.length}`, 1)], total: 2, hasMore: calls.length === 1 }
      },
      (raw) => NcActivityFilesAnswerSchema.parse(raw),
      day,
    )
    expect(calls[0]).toMatchObject({
      kinds: ACTIVITY_FILE_KINDS,
      fromMs: 0,
      toMs: 10_000,
      offset: 0,
    })
    expect(calls[1]).toMatchObject({ offset: 1 })
    expect(result.state === 'answered' && result.data.files).toHaveLength(2)
  })

  it('a malformed files answer fails the read', async () => {
    const result = await readFilesDay(
      async () => ({ nope: true }),
      (raw) => NcActivityFilesAnswerSchema.parse(raw),
      day,
    )
    expect(result.state).toBe('failed')
  })

  it('cuts local days at midnight, today ending now', () => {
    const now = new Date(2026, 11, 15, 14, 30).getTime()
    const today = activityDay(now, 0)
    expect(today.fromMs).toBe(new Date(2026, 11, 15).getTime())
    expect(today.toMs).toBe(now)
    const yesterday = activityDay(now, 1)
    expect(yesterday.toMs).toBe(today.fromMs - 1)
  })
})

describe('a replaced delivery in the Activity tab (planning#1481)', () => {
  const view = joinActivity(
    reads({
      history: [
        answered({
          entries: [
            entry('a', 3),
            entry('r', 2, { replacedBy: { ruleId: 'bell', ruleName: 'Doorbell' } }),
          ],
          cut: false,
        }),
      ],
    }),
  )

  it('is its own status, names the rule that replaced it, and a sent filter does not match it', () => {
    const replaced = view.items.find((i) => i.id === 'delivery:r')
    expect(replaced?.status).toBe('replaced')
    expect(replaced?.replacedByRule).toBe('Doorbell')
    const sent = applyActivityFilters(view.items, { ...NO_ACTIVITY_FILTERS, statuses: ['sent'] })
    expect(sent.map((i) => i.id)).toEqual(['delivery:a'])
  })
})

describe('applyActivityFilters', () => {
  const view = joinActivity(
    reads({
      history: [
        answered({
          entries: [
            entry('a', 3, { targetId: 't1' }),
            entry('b', 2, { targetId: 't2', status: 'dead', ruleId: 'r2', ruleName: 'Garden' }),
          ],
          cut: false,
        }),
      ],
      exports: answered([exportRow('x', 1)]),
    }),
  )

  it('narrows by chip (AND) and widens by value (OR)', () => {
    const ids = (f: Partial<typeof NO_ACTIVITY_FILTERS>): string[] =>
      applyActivityFilters(view.items, { ...NO_ACTIVITY_FILTERS, ...f }).map((i) => i.id)
    expect(ids({})).toEqual(['delivery:a', 'delivery:b', 'export:x'])
    expect(ids({ statuses: ['dead'] })).toEqual(['delivery:b'])
    expect(ids({ targetIds: ['t1', 't2'] })).toEqual(['delivery:a', 'delivery:b'])
    expect(ids({ kinds: ['export'] })).toEqual(['export:x'])
    expect(ids({ ruleIds: ['r2'], deviceIds: ['7'] })).toEqual(['delivery:b'])
    expect(ids({ search: 'GARDEN' })).toEqual(['delivery:b'])
  })
})

describe('a file as the card draws it', () => {
  it('draws a picture by its own bytes and a video by its poster, and a posterless video not at all', () => {
    expect(fileThumbPath(file('a', 1, { mediaType: 'image', mime: 'image/jpeg' }))).toBe(
      '/addon/x/nc-artifact-read/a',
    )
    expect(fileThumbPath(file('v', 1, { posterArtifactId: 'p' }))).toBe(
      '/addon/x/nc-artifact-read/p',
    )
    expect(fileThumbPath(file('v', 1))).toBeNull()
    expect(fileThumbPath(file('s', 1, { mediaType: 'audio', mime: 'audio/aac' }))).toBeNull()
  })

  it('names a file by the extension its mime says', () => {
    expect(fileNameOf(file('v', 1))).toBe('v.mp4')
    expect(fileNameOf(file('g', 1, { mime: 'image/gif', mediaType: 'gif' }))).toBe('g.gif')
    expect(fileNameOf(file('u', 1, { mime: 'application/zip' }))).toBe('u.zip')
  })
})

describe('activityTopMs', () => {
  it('opens the axis just above the newest entry, not at now', () => {
    const now = 10 * 3_600_000
    expect(activityTopMs([{ atMs: 2 * 3_600_000 }, { atMs: 3 * 3_600_000 }], now)).toBe(
      3 * 3_600_000 + 60_000,
    )
  })
  it('never goes past now, and falls back to now with nothing shown', () => {
    expect(activityTopMs([{ atMs: 1_000_000 }], 1_000_010)).toBe(1_000_010)
    expect(activityTopMs([], 5_000)).toBe(5_000)
  })
})

describe("loadActivityDay — the Timeline's day read", () => {
  // The DST spec needs a zone that has one.
  // Pinned while the describe is COLLECTED: `start` below is computed then,
  // before any beforeAll runs, and must be a Rome midnight on every host.
  const zone = process.env['TZ']
  process.env['TZ'] = 'Europe/Rome'
  afterAll(() => {
    if (zone === undefined) delete process.env['TZ']
    else process.env['TZ'] = zone
  })
  const start = new Date(2026, 5, 10, 0, 0, 0, 0).getTime()
  const parse = {
    history: (raw: unknown) => NcHistoryAnswerSchema.parse(raw),
    files: (raw: unknown) => NcActivityFilesAnswerSchema.parse(raw),
  }

  it('bounds both reads to [dayStart, next local midnight) and never asks for everyone', async () => {
    const history: Array<Record<string, unknown>> = []
    const files: Array<Record<string, unknown>> = []
    await loadActivityDay(
      {
        history: async (input) => {
          history.push(input)
          return { entries: [] }
        },
        files: async (input) => {
          files.push(input)
          return { artifacts: [], total: 0, hasMore: false }
        },
      },
      parse,
      start,
    )
    const end = new Date(2026, 5, 11, 0, 0, 0, 0).getTime() - 1
    expect(history[0]).toMatchObject({ since: start, until: end })
    expect(files[0]).toMatchObject({ fromMs: start, toMs: end })
    expect(history.every((c) => !('allUsers' in c))).toBe(true)
  })

  it("returns the day's deliveries as items at their fire time", async () => {
    const items = await loadActivityDay(
      {
        history: async () => ({ entries: [entry('a', start + 1000)] }),
        files: async () => ({ artifacts: [], total: 0, hasMore: false }),
      },
      parse,
      start,
    )
    expect(items.map((i) => [i.id, i.atMs])).toEqual([['delivery:a', start + 1000]])
  })

  it('throws when a source failed, so the Timeline reports it instead of drawing an empty day', async () => {
    await expect(
      loadActivityDay(
        {
          history: async () => {
            throw new Error('offline')
          },
          files: async () => ({ artifacts: [], total: 0, hasMore: false }),
        },
        parse,
        start,
      ),
    ).rejects.toThrow(/offline/)
  })

  it('follows the local calendar over a DST change: 23 h in spring, 25 h in autumn', () => {
    const spring = activityDayAt(new Date(2026, 2, 29, 0, 0, 0, 0).getTime())
    const autumn = activityDayAt(new Date(2026, 9, 25, 0, 0, 0, 0).getTime())
    expect(spring.toMs - spring.fromMs + 1).toBe(23 * 3_600_000)
    expect(autumn.toMs - autumn.fromMs + 1).toBe(25 * 3_600_000)
  })
})
