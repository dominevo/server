/**
 * The shape of what another node declares about itself (planning#1626, D1267).
 *
 * `$hub.registerNode` hands over whatever that node sent. The hub keeps a declaration and applies
 * it again when its own manifests change, so a malformed one is refused before it is kept: held, it
 * would fail every later pass, the one at boot included. A field this hub does not know is no
 * reason to refuse (a newer or older agent may send it) and is dropped.
 */
import { NODE_DECLARATION_INVALID_TYPE, type RegisterNodeParams } from '@dominevo/server/system'
import { Errors } from 'moleculer'
import { z } from 'zod'

export const MALFORMED_DECLARATION_REASON = 'malformed-declaration'

const AgentDeclarationSchema = z.object({
  nodeId: z.string().min(1),
  addons: z.array(
    z.object({
      addonId: z.string(),
      capabilities: z.array(z.string()),
      // Judged one by one by the node registry, which leaves out a bad kind and keeps the rest.
      eventKinds: z.array(z.unknown()).optional(),
    }),
  ),
  nativeCaps: z
    .array(
      z.object({
        capName: z.string(),
        // Without an owner the capability is refused on its own, not the whole declaration.
        addonId: z.string().default(''),
        deviceIds: z.array(z.number()),
      }),
    )
    .optional(),
  rootPackage: z.object({ name: z.string(), version: z.string() }).optional(),
})

export type ParsedAgentDeclaration =
  | { readonly ok: true; readonly declared: RegisterNodeParams }
  /** `where` names the first field that is wrong, never its value. */
  | { readonly ok: false; readonly where: string }

export function parseAgentDeclaration(sent: unknown): ParsedAgentDeclaration {
  const parsed = AgentDeclarationSchema.safeParse(sent)
  if (parsed.success) return { ok: true, declared: parsed.data }
  return { ok: false, where: parsed.error.issues[0]?.path.join('.') ?? '' }
}

export function malformedDeclarationError(nodeId: string, where: string): Error {
  return new Errors.MoleculerClientError(
    `${MALFORMED_DECLARATION_REASON}: the registration of "${nodeId}" is not valid at "${where}"`,
    422,
    NODE_DECLARATION_INVALID_TYPE,
    { reason: MALFORMED_DECLARATION_REASON, nodeId, where },
  )
}
