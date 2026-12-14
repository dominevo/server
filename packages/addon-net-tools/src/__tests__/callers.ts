import type { CapCaller, INetHostsProvider } from '@dominevo/types'
import type { FilesService } from '../hub/files-provider.js'

export const ALICE: CapCaller = { userId: 'user-alice', isAdmin: false }
export const BOB: CapCaller = { userId: 'user-bob', isAdmin: false }
export const ADMIN: CapCaller = { userId: 'user-admin', isAdmin: true }

type Without<T> = Omit<T, 'caller'>
type In<F extends (input: never) => unknown> = Without<Parameters<F>[0]>

/** The hosts provider as one person sees it: the hub stamps `caller`, a spec does it here. */
export function hostsAs(p: INetHostsProvider, caller: CapCaller) {
  return {
    listHosts: () => p.listHosts({ caller }),
    getHost: (i: In<INetHostsProvider['getHost']>) => p.getHost({ ...i, caller }),
    createHost: (i: In<INetHostsProvider['createHost']>) => p.createHost({ ...i, caller }),
    updateHost: (i: In<INetHostsProvider['updateHost']>) => p.updateHost({ ...i, caller }),
    removeHost: (i: In<INetHostsProvider['removeHost']>) => p.removeHost({ ...i, caller }),
    addShare: (i: In<INetHostsProvider['addShare']>) => p.addShare({ ...i, caller }),
    updateShare: (i: In<INetHostsProvider['updateShare']>) => p.updateShare({ ...i, caller }),
    removeShare: (i: In<INetHostsProvider['removeShare']>) => p.removeShare({ ...i, caller }),
    listIdentities: (_i?: object) => p.listIdentities({ caller }),
    saveIdentity: (i: In<INetHostsProvider['saveIdentity']>) => p.saveIdentity({ ...i, caller }),
    removeIdentity: (i: In<INetHostsProvider['removeIdentity']>) =>
      p.removeIdentity({ ...i, caller }),
    testConnection: (i: In<INetHostsProvider['testConnection']>) =>
      p.testConnection({ ...i, caller }),
    checkHostKey: (i: In<INetHostsProvider['checkHostKey']>) => p.checkHostKey({ ...i, caller }),
    trustHostKey: (i: In<INetHostsProvider['trustHostKey']>) => p.trustHostKey({ ...i, caller }),
    forgetHostKey: (i: In<INetHostsProvider['forgetHostKey']>) => p.forgetHostKey({ ...i, caller }),
    listKnownHosts: (_i?: object) => p.listKnownHosts({ caller }),
  }
}

/** The files provider as one person sees it. The service extras take the owner, as the data plane does. */
export function filesAs(p: FilesService, caller: CapCaller) {
  const owner = caller.userId
  return {
    listProtocols: (i: { reachNodeId?: string } = {}) => p.listProtocols({ ...i, caller }),
    listBrowsable: (_i?: object) => p.listBrowsable({ caller }),
    list: (i: In<FilesService['list']>) => p.list({ ...i, caller }),
    offerFile: (i: In<FilesService['offerFile']>) => p.offerFile({ ...i, caller }),
    rename: (i: In<FilesService['rename']>) => p.rename({ ...i, caller }),
    remove: (i: In<FilesService['remove']>) => p.remove({ ...i, caller }),
    mkdir: (i: In<FilesService['mkdir']>) => p.mkdir({ ...i, caller }),
    checkFile: (i: Omit<Parameters<FilesService['checkFile']>[0], 'owner'>) =>
      p.checkFile({ ...i, owner }),
    upload: (i: Omit<Parameters<FilesService['upload']>[0], 'owner'>) => p.upload({ ...i, owner }),
    reachNodeOf: (hostId: string) => p.reachNodeOf(owner, hostId),
  }
}
