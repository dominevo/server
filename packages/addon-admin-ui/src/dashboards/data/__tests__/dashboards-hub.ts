/**
 * A hub that answers the `dashboards` and `sharing` caps over a real socket, out of a fake port. What
 * goes in and out is judged by the schemas of the caps: a call the hub would not take fails here.
 *
 * The token of a connection is the id of the person who calls.
 */
import { createSystem, type System } from '@dominevo/sdk'
import { dashboardsCapability, sharingCapability } from '@dominevo/types'
import type { DashboardContent } from '@dominevo/types/client'
import { initTRPC, type TRPCError } from '@trpc/server'
import { applyWSSHandler } from '@trpc/server/adapters/ws'
import superjson from 'superjson'
import { WebSocketServer } from 'ws'
import { z } from 'zod'
import { freePort, type Gate } from '../../../../../sdk/src/__tests__/local-hub'
import type { FakeDashboardsPort } from '../fake-port'
import type { DashboardCondition } from '../port'

const HOST = '127.0.0.1'
const RETRY_MS = 20
/** No spec waits this long: what is given up earlier was not given up by the SDK. */
const UNREACHED_MS = 60_000

const { list, get, create, update, duplicate, delete: remove } = dashboardsCapability.methods
const { judgeConditions, listPeople } = dashboardsCapability.methods
const { listGrants, grant, revoke } = sharingCapability.methods

/** The fake judges the document itself, as the hub does; this only says that there is one. */
function isDocument(raw: unknown): raw is DashboardContent {
  return typeof raw === 'object' && raw !== null && 'pages' in raw
}

function documentOf(raw: unknown): DashboardContent {
  if (!isDocument(raw)) throw new Error('no document was sent')
  return raw
}

/** The fake reads no condition. */
const ANY_CONDITION = { kind: 'all', children: [] } as const satisfies DashboardCondition['when']

export class DashboardsHub {
  /** The title of every update the hub EXECUTED, across restarts. */
  readonly updates: string[] = []
  /** When set, an update is written but answered only once this opens. */
  answerGate: Gate | null = null
  /** When set, every call of the two caps ends in it. */
  failure: TRPCError | null = null
  private wss: WebSocketServer | null = null

  private constructor(
    private readonly port: number,
    private readonly fake: FakeDashboardsPort,
  ) {}

  static async start(fake: FakeDashboardsPort): Promise<DashboardsHub> {
    const hub = new DashboardsHub(await freePort(), fake)
    await hub.comeBack()
    return hub
  }

  private router() {
    const t = initTRPC.context<{ readonly userId: string }>().create({ transformer: superjson })
    const call = t.procedure.use(({ ctx, next }) => {
      if (this.failure) throw this.failure
      return next({ ctx: { caller: this.fake.as(ctx.userId) } })
    })
    return t.router({
      auth: t.router({
        me: t.procedure.query(({ ctx }) => ({ id: ctx.userId, username: ctx.userId })),
      }),
      live: t.router({
        onEvent: t.procedure
          .input(z.object({ category: z.string() }))
          .subscription(async function* (this: void, { signal }) {
            yield { category: 'hello' }
            await new Promise<void>((resolve) => {
              signal?.addEventListener('abort', () => resolve())
            })
          }),
      }),
      dashboards: t.router({
        list: call
          .input(list.input)
          .query(async ({ ctx }) => list.output.parse(await ctx.caller.list())),
        get: call
          .input(get.input)
          .query(async ({ ctx, input }) => get.output.parse(await ctx.caller.get(input.id))),
        create: call
          .input(create.input)
          .mutation(async ({ ctx, input }) =>
            create.output.parse(await ctx.caller.create(documentOf(input.content))),
          ),
        update: call.input(update.input).mutation(async ({ ctx, input }) => {
          const content = documentOf(input.content)
          const answer = await ctx.caller.update({ ...input, content })
          this.updates.push(content.title)
          await this.answerGate?.opened
          return update.output.parse(answer)
        }),
        duplicate: call
          .input(duplicate.input)
          .mutation(async ({ ctx, input }) =>
            duplicate.output.parse(await ctx.caller.duplicate(input)),
          ),
        delete: call
          .input(remove.input)
          .mutation(async ({ ctx, input }) =>
            remove.output.parse(await ctx.caller.delete(input.id)),
          ),
        judgeConditions: call
          .input(judgeConditions.input)
          .query(async ({ ctx, input }) =>
            judgeConditions.output.parse(
              await ctx.caller.judgeConditions(
                input.conditions.map(({ widgetId }) => ({ widgetId, when: ANY_CONDITION })),
              ),
            ),
          ),
        listPeople: call
          .input(listPeople.input)
          .query(async ({ ctx, input }) =>
            listPeople.output.parse(await ctx.caller.listPeople(input.id)),
          ),
      }),
      sharing: t.router({
        listGrants: call.input(listGrants.input).query(async ({ ctx, input: { resource } }) => {
          const grants = await ctx.caller.listGrants(resource.id)
          return listGrants.output.parse(grants.map((one) => ({ resource, ...one })))
        }),
        grant: call.input(grant.input).mutation(async ({ ctx, input }) => {
          const { resource, userId, level } = input
          if (level === undefined) throw new Error('a dashboard grant needs a level')
          const given = await ctx.caller.share({ id: resource.id, userId, level })
          return grant.output.parse({ resource, ...given })
        }),
        revoke: call
          .input(revoke.input)
          .mutation(async ({ ctx, input: { resource, userId } }) =>
            revoke.output.parse(await ctx.caller.unshare({ id: resource.id, userId })),
          ),
      }),
    })
  }

  async goAway(): Promise<void> {
    const wss = this.wss
    if (wss === null) return
    this.wss = null
    for (const client of wss.clients) client.terminate()
    await new Promise<void>((resolve) => wss.close(() => resolve()))
  }

  async comeBack(): Promise<void> {
    const wss = new WebSocketServer({ host: HOST, port: this.port })
    applyWSSHandler({
      wss,
      router: this.router(),
      createContext: ({ info }) => ({ userId: info.connectionParams?.['token'] ?? '' }),
    })
    await new Promise<void>((resolve, reject) => {
      wss.once('listening', resolve)
      wss.once('error', reject)
    })
    this.wss = wss
  }

  /** The SDK of one browser, signed in as this person. */
  open(userId: string): System {
    return createSystem({
      serverUrl: `http://${HOST}:${this.port}`,
      token: userId,
      useWebSocket: true,
      retryDelayMs: RETRY_MS,
      maxRetryDelayMs: RETRY_MS,
      commandSendLimitMs: UNREACHED_MS,
    })
  }
}
