/** One open data channel as the carrier needs it: ordered, nothing lost, and it says what arrived. */
export interface ReliableChannel {
  /** Hands a message over. Answers the number of its last packet. */
  send(message: string | Uint8Array): number
  /** Whether the client has everything up to this packet. */
  has(packet: number): boolean
  /** Every message is out: the client is told that the channel ends. */
  end(): void
  /** Frees the connection at once, whatever is still on its way. */
  destroy(): void
}

/** What comes back. One owner, named before the channel opens. */
export interface ChannelEvents {
  /** The client confirmed packets: ask {@link ReliableChannel.has}. */
  arrived(): void
  text(message: string): void
  binary(message: Buffer): void
  /** The client's own software was heard, whatever it said. */
  heard(): void
  /** The connection is gone. Called once, never after `destroy`. */
  lost(detail: string): void
}
