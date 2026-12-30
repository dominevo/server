/**
 * A socket client that numbers its wire messages with a counter of its own, as
 * `@trpc/client` 11.28 does: the id on the wire is then not the operation's id.
 */
import type { TRPCWebSocketClient } from '@trpc/client'
import { observable } from '@trpc/server/observable'

export function withSeparateWireIds(client: TRPCWebSocketClient): TRPCWebSocketClient {
  const request = client.request.bind(client)
  let lastRequestId = 0
  client.request = (args) =>
    observable((observer) =>
      request({ ...args, op: { ...args.op, id: ++lastRequestId } }).subscribe(observer),
    )
  return client
}
