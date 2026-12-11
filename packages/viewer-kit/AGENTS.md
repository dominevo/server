# AGENTS.md — packages/viewer-kit

Types only. `index.d.ts` is the whole package: one declaration of the viewer's plugin host API.

- The host (`viewer/src/plugins/viewer-kit.ts`) is the truth. Add or change an export here only after the
  host has it, and run `npx tsx scripts/check-viewer-kit-parity.ts` (value exports and `HOST_API` must agree).
- No runtime code, no build step, no dependency beyond the `react` / `react-native` peers.
- A type an addon wants that the host does not export is a request to the host, not a declaration here.
- A change adds a changelog line: `npm run changelog:add -- @dominevo/viewer-kit "<one line>"`.
