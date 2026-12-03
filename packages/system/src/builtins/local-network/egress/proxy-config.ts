import type { ProxyRouteConfig } from '@dominevo/types'

/** Validate the non-secret fields of an upstream proxy route. The message never echoes a value. */
export function assertValidProxyConfig(config: ProxyRouteConfig): void {
  if (config.host.trim().length === 0) throw new Error('Invalid proxy host')
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error('Invalid proxy port')
  }
}
