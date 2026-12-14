# Net tools

Hosts on the network, each reached from the node you choose: files on their
shares, a terminal and network tools. A host keeps one sign-in (a reference to an
identity in the hub keychain) and its pinned SSH host key; a key that changes
stops the connection.

Files are served over SFTP (built in) and SMB (a Python client each node prepares for
itself; a node that cannot says so by name, and the share form shows it). See
[net-share-backends](../../docs/architecture/net-share-backends.md).

<!-- readme:generated:start (derived from the manifest; edit outside this block) -->

Package `@dominevo/addon-net-tools` on npm.

## What it provides

- **Net tools** (`net-tools`): Hosts on the network: files on their shares, a terminal and network tools, each reached from the node you choose. Category: system.
  - Capabilities: `net-hosts`, `net-files`, `net-reach`.

## Requirements

- Placement: any-node.
- A Dominevo hub. An agent is used only where the placement above allows it.

See [CHANGELOG.md](./CHANGELOG.md) for what changed in each version.

<!-- readme:generated:end -->
