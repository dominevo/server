---
id: D1134
title: The ESPHome device builder runs inside the ESPHome addon on the hub, and offloads compiles to nodes paired as build servers
status: accepted
date: 2026-12-05
supersedes:
applies-to:
  - packages/addon-provider-esphome/src/**
---

## Context

The operator wants the ESPHome device builder (YAML editor, validate, compile,
install, logs) inside the viewer, without Home Assistant. Each board's own web
page is already one click away: the board container's `device-admin-link`
returns the board's `web_server` address (planning#954 P0). This record covers
only the builder.

The alternatives:

- **Proxy the builder that Home Assistant hosts.** Rejected. It keeps Home
  Assistant as a dependency, which is the thing being removed.
- **Rewrite the dashboard as a Dominevo page.** Rejected. The upstream
  dashboard is open source and maintained, and a copy would drift on every
  ESPHome release.
- **Run the whole dashboard on the node that compiles.** Rejected. It needs a
  hub-to-agent HTTP and WebSocket tunnel that does not exist; the mesh is unary
  RPC (D1133).
- **Compile on another node through a Dominevo cap call** (send the YAML and
  secrets, run `esphome compile` there). This was the first plan. It is
  rejected because upstream now does it natively. The built-in `esphome
  dashboard` was removed from ESPHome and replaced by the separately packaged
  ESPHome Device Builder (`esphome-device-builder`). That builder has a
  "send builds to another dashboard" feature: a paired build server compiles,
  and the firmware still installs from the originating dashboard. A Dominevo
  copy of that would duplicate it and drift.

## Decision

The `provider-esphome` addon owns the builder end to end.

- **Runtime.** The addon's managed Python environment (D827) installs
  `esphome-device-builder[esphome]`.
  - The version is an addon setting. The default is a version pinned in the
    package. Choosing another version installs it into a per-version
    environment beside the default, and nothing is upgraded silently.
- **Process.**
  - On the hub, the addon spawns `esphome-device-builder <configDir>` on
    demand.
  - It listens with `--socket` inside a 0700 directory of the addon's data
    directory, never on a TCP port. Upstream leaves the socket mode to the
    umask, so the directory is the access control, as upstream's own docs say.
  - The hub's data plane sends `X-Forwarded-Prefix:
    /addon/provider-esphome/builder`, so the SPA's `<base href>` resolves
    under the mount.
  - It drops `Origin` and every client forwarding header, and sends
    `Host: localhost`. Upstream refuses a browser request whose Origin is not its own
    Host (`helpers/auth.py` `reject_untrusted_browser_request`, called from
    `api/ws.py`), the hub's data plane has already dropped the browser's Host, and the hub
    checked the Origin and the session itself; a request without Origin passes.
    `*` is never used.
- **Serving.** The addon's own data plane (`ctx.dataPlane.serve`, with
  `websocket: true`, D1133, access `admin`) forwards to that socket. The viewer
  shows it as an `app-source` web app, admin only (D1096).
- **Lifecycle.**
  - The child starts on the first request.
  - It stops after an idle period with no request and no open socket, and never
    while a compile, upload or log stream is running.
  - Its process group is reaped with the runner (D668).
- **Configuration ownership.**
  - The YAML files live in the hub addon's storage. That is the single copy;
    the dashboard edits it directly.
  - `secrets.yaml` is not stored. It is written as a 0600 file from the
    keychain each time the child is spawned, and removed when the child exits.
    Board keys stay `password` fields (dominevo-secrets).
- **Compiling on another node.**
  - Upstream's remote build does it.
  - On a node the operator enables as a build server, the ESPHome addon runs a
    second `esphome-device-builder` with the Build server role only. Its user
    interface is never served.
  - The hub's builder pairs with it. Pairing needs the receiver's "Pairing
    requests" window to be open, and that window cannot be reached through the
    hub (D1133). So the node's addon opens the window and accepts the request
    through the builder's local WebSocket API. It does this only after the
    operator has compared the fingerprint in a Dominevo dialog, the same
    out-of-band check upstream asks a human to make.
  - The firmware still installs from the hub's builder. Default: compile on the
    hub.
- **New boards.**
  - A board the builder creates is added to the integration's board list.
  - Adoption into Dominevo stays the operator's pick (D356).

## Consequences

- The ESPHome addon gains a Python dependency on every node that is a build
  server.
- A build server opens upstream's peer-link listener on the LAN. It is
  advertised over mDNS and authenticated by the Noise XX pairing. It is a
  second network path beside the mesh, owned by upstream. It exists only on
  nodes the operator enabled.
- Remote build is designed for one LAN. A node across a VPN is best effort,
  as upstream states.
- Compiling is CPU- and disk-heavy, with a toolchain cache per version. The
  idle stop frees the dashboard but not that cache. A cleanup action belongs
  in the addon's settings.
- The one-time import from an existing Home Assistant ESPHome folder is a
  manual operator step. No code path keeps reading from Home Assistant.

## Enforcement

- A spec on the spawn arguments: a socket path, never `--address` or
  `--port`. Upstream (1.29) has no relative-URL flag: the subpath comes from
  the `X-Forwarded-Prefix` request header, so the same spec file pins that
  header on every forwarded request and that no client can replace it.
- A spec on the secrets file: mode 0600, written before spawn, removed on
  exit.
- A spec on the idle stop: no stop while a job or socket is open.
- `check-secret-fields-declared` covers the board keys.
