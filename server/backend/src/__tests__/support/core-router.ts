/**
 * The hub's real app router, and a stand-in with the same procedures that only says who called.
 * A spec that needs "every core path" takes it from here, so a new procedure is in it by itself.
 */
import { ALL_CAPABILITY_DEFINITIONS } from '@dominevo/types'
import { z } from 'zod'
import { capNameToNamespace } from '../../api/trpc/server-provided-caps.js'
import { buildAppRouter, type AppRouter, type RouterServices } from '../../api/trpc/trpc.router.js'
import { protectedProcedure, trpcRouter } from '../../api/trpc/trpc.middleware.js'

/**
 * Documented test boundary: the builders only store the services, never call them at build time.
 * `real` are the ones a spec does call.
 */
export function inertRouterServices(real: Partial<RouterServices> = {}): RouterServices {
  const inert: unknown = new Proxy(function inertTarget() {}, {
    get: (_t, prop) => (prop === 'then' || typeof prop === 'symbol' ? undefined : inert),
    apply: () => inert,
  })
  const services: unknown = new Proxy(
    { configService: { get: () => 'x' }, ...real },
    { get: (known, prop) => (prop in known ? Reflect.get(known, prop) : inert) },
  )
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- see above
  return services as RouterServices
}

/** Every procedure of the real router: its dotted path and its kind. */
export function realProcedures(): ReadonlyArray<{ readonly path: string; readonly type: string }> {
  const { procedures } = buildAppRouter(inertRouterServices())._def
  return Object.entries(procedures).map(([path, procedure]) => {
    const type: unknown = Reflect.get(Reflect.get(Object(procedure), '_def'), 'type')
    return { path, type: typeof type === 'string' ? type : 'query' }
  })
}

/** Does this JSON Schema have an object with a level and a text: a log line? */
function hasLogLine(schema: unknown): boolean {
  if (schema === null || typeof schema !== 'object') return false
  const fields = Object.keys(Object(Reflect.get(schema, 'properties')))
  if (fields.includes('level') && ['message', 'msg', 'text'].some((f) => fields.includes(f))) {
    return true
  }
  return Object.values(schema).some(hasLogLine)
}

/** Does a capability method answer with log lines, by the schema of its answer? */
export function answersLogLines(path: string): boolean {
  const [namespace, method = ''] = path.split('.')
  const cap = ALL_CAPABILITY_DEFINITIONS.find(({ name }) => capNameToNamespace(name) === namespace)
  const output: unknown = Reflect.get(Object(Reflect.get(Object(cap?.methods), method)), 'output')
  return (
    output instanceof z.ZodType &&
    hasLogLine(z.toJSONSchema(output, { unrepresentable: 'any', io: 'input' }))
  )
}

/**
 * The real router's queries and mutations, each answering with the principal it ran as. The real
 * handlers must not run in a spec: among them are the ones that restart the process.
 */
export function whoCallsRouter(): AppRouter {
  const byNamespace = new Map<string, Record<string, unknown>>()
  for (const { path, type } of realProcedures()) {
    if (type === 'subscription') continue
    const dot = path.indexOf('.')
    const namespace = path.slice(0, dot)
    const answer = protectedProcedure
    const stub =
      type === 'mutation'
        ? answer.mutation(({ ctx }) => ctx.user?.id ?? null)
        : answer.query(({ ctx }) => ctx.user?.id ?? null)
    byNamespace.set(namespace, { ...byNamespace.get(namespace), [path.slice(dot + 1)]: stub })
  }
  const routers = [...byNamespace].map(([namespace, stubs]) => [
    namespace,
    trpcRouter(stubs as Parameters<typeof trpcRouter>[0]),
  ])
  // Documented test boundary: same paths and kinds as the app router, other handlers.
  return trpcRouter(Object.fromEntries(routers)) as unknown as AppRouter
}
