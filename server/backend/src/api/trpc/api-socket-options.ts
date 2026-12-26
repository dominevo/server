import type { ServerOptions } from 'ws'

/**
 * The largest message the API socket takes, after decompression. A larger one closes the socket with
 * 1009 before it is parsed. It binds everybody. 64 MiB because one message can still carry two
 * enrolment photos of 24 MiB; the request census (`largestWsMessageBytes`) says when those are gone and this can come down.
 */
export const API_SOCKET_MAX_MESSAGE_BYTES = 64 * 1024 * 1024

/**
 * How the tRPC WebSocket server is built.
 *
 * `perMessageDeflate` is NOT the default - `ws` ships it off - and the viewer talks to us over
 * `wsLink` EXCLUSIVELY, so without this every boot response travelled uncompressed while the HTTP
 * routes were getting brotli. Measured on the live hub: `deviceManager.listAll` is 271 KB raw and
 * 22 KB brotli, and the whole viewer boot is ~1.8 MB of tRPC JSON.
 *
 * The zlib settings are deliberately conservative rather than maximal. `serverNoContextTakeover` + a
 * 1024-byte window mean each connection keeps NO persistent deflate context between messages: it
 * costs a few points of ratio and it bounds per-socket memory, which is the trade this hub wants -
 * it has hit a heap ceiling before, and a compression context per viewer is exactly the kind of
 * growth that is invisible until it is not. `threshold` leaves small frames (subscription ticks)
 * alone, where framing overhead would exceed the saving.
 */
export const API_SOCKET_OPTIONS: ServerOptions = {
  noServer: true,
  maxPayload: API_SOCKET_MAX_MESSAGE_BYTES,
  perMessageDeflate: {
    threshold: 1024,
    zlibDeflateOptions: { level: 3, memLevel: 7, chunkSize: 16 * 1024 },
    zlibInflateOptions: { chunkSize: 16 * 1024 },
    serverNoContextTakeover: true,
    clientNoContextTakeover: true,
    serverMaxWindowBits: 10,
    concurrencyLimit: 10,
  },
}
