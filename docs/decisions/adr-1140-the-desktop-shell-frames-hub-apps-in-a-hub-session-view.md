---
id: D1140
title: The desktop shell frames hub apps in a hub-session view through the bridge, and apps ask for platform capabilities, never for a platform
status: accepted
date: 2026-12-08
supersedes:
applies-to:
  - packages/desktop/src/role/**
  - packages/types/src/desktop/**
  - viewer/src/apps/admin-frame.ts
  - viewer/src/platform/**
---

## Context

The desktop app (Electron) already runs the same viewer shell as iOS/Android: the
react-native-web export, loaded at the origin `dominevo-viewer://app`, with the
drawer, `apps.listApps` and the addons' rn-plugin sub-apps. Three things still
differ from mobile:

1. Framed apps. `planAdminFrame` frames a web-kind app (Admin, ESPHome Builder,
   addon pages) only when the page origin equals the hub's. On desktop the origin is
   never the hub's, so every framed app opens a browser tab, outside the shell and
   without the app's session. Mobile frames them in a native WebView after a
   one-time handoff (`webview-handoff`).
2. Sign-in. The viewer called the web sign-in path; the hub refused the
   `dominevo-viewer://` return address (#990). Fixed by routing the desktop through
   the bridge's `openAuthSession` (viewer 7636a316): the first use of the bridge.
3. Platform features. The bridge exposes only hub discovery, preparation and the
   auth window. There are no files, save dialog, notifications, secure storage or
   wake lock, and rn-plugins get no such API on any platform.

React Native for macOS/Windows was considered: no Linux, no Expo support, most
native dependencies missing. Electron already covers the three desktop systems and
has Node.js in its main process, which the planned file and Docker/Unraid apps
need.

## Decision

The desktop is a third platform target beside native and web, reached only through
the typed preload bridge (`window.dominevoDesktop`, contract in
`packages/types/src/desktop/viewer-bridge.ts`, keys pinned by a spec).

- A hub app the shell frames on desktop is shown in a main-process view bound to
  that hub's own session partition, entered with the same one-time handoff mobile
  uses. The renderer never gets the session token, and the view never gets the
  bridge. The view holds no permission but fullscreen and sanitized clipboard
  write on its own hub origin (camera, microphone, notifications, location, HID
  and screen capture are denied and logged), opens no window of its own, and is
  closed when the viewer page that asked for it reloads, navigates away or crashes.
- Viewer code asks a `PlatformCapabilities` interface for a feature (storage,
  files, save, notifications, wake lock, discovery, auth session, app frame). Each
  platform implements it: expo modules on mobile, the bridge on desktop, today's
  fallbacks on web. A feature the host lacks is reported absent and its UI is
  hidden; no code branches on a platform name outside the implementations.
- Privileged capabilities (host files outside a picker, the Docker socket, SSH) are
  desktop-only. An app declares each one in its manifest, the operator grants it
  per app on the desktop, and it is never exposed to a framed web page.

## Consequences

- The bridge grows by versioned keys (`bridgeApi` bumps); an old shell with a new
  viewer reports the new keys absent and the viewer falls back.
- `planAdminFrame` gains a `desktop-view` plan. The new-tab plan stays only for a
  plain browser.
- Every framed hub view is one main-process object to size, focus and close with
  the shell's layout; the shell sends it its bounds.
- rn-plugins get capabilities through a new host API version, later (phase 4).
- Cost: one more implementation of each capability, and desktop specs for each.

## Enforcement

- `viewer-bridge-keys.test.ts` pins the preload keys to the contract.
- A guard (phase 5): no `Platform.OS`/`isDesktop` branch outside `viewer/src/platform/**`.
- The framed view's partition and no-bridge rule: a main-process spec.
