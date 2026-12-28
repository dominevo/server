import { networkInterfaces } from 'node:os'
import { derivePairClass, type NetworkInterfaceMap } from '../webrtc/session.js'
import { ADDRESSES_MAX } from './limits.js'

/** Networks of containers and virtual machines on this host: no client is on them. */
const VIRTUAL = /^(?:docker|br-|veth|virbr|cni|flannel|cali|podman|lxcbr)/

const bare = (address: string): string => address.split('%')[0] ?? address

/** A client at home or on the mesh can be here. Loopback and link-local addresses are neither. */
export function isHomeOrMesh(address: string): boolean {
  const host = bare(address).toLowerCase()
  if (/^(?:127\.|169\.254\.|fe[89ab]|::1$|::$|::ffff:)/.test(host)) return false
  return derivePairClass('host', `${host}:0`) !== 'public'
}

/** The addresses this hub has at home and on the mesh, and none that the internet reaches. */
export function ownAddresses(
  interfaces: NetworkInterfaceMap = networkInterfaces(),
): readonly string[] {
  const found = Object.entries(interfaces)
    .filter(([name]) => !VIRTUAL.test(name))
    .flatMap(([, entries]) => entries ?? [])
    .filter((entry) => !entry.internal && isHomeOrMesh(entry.address))
    .map((entry) => bare(entry.address))
  const v4First = [
    ...found.filter((a) => !a.includes(':')),
    ...found.filter((a) => a.includes(':')),
  ]
  return [...new Set(v4First)].slice(0, ADDRESSES_MAX)
}
