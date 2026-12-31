---
name: dominevo-app
description: Offer an app from a Dominevo addon — pick the form (a web page in the admin shell via `app-page`, a native React Native app the viewer runs via an `rn-plugin` entry, both from one addon, or a device-page widget), the host API version a native app declares, what each form can reach, i18n, the version / cache key, testing a native bundle against a fake host, deploying it, and the refusal screens the viewer shows. Use for "add an app", "a page in the shell", "a native app in the viewer", "host-mismatch", "the app does not open", "my rebuilt app is not picked up".
---

# An app from an addon

An app is one `app-source` capability entry: id, label, icon, `entry`, who may
see it. The shell lists every provider's apps (`apps.listApps`), filtered by the
caller's role and features. What differs between the forms is the `entry` and
where the code runs. Start from the scaffold, never from a blank file.

## 1. Choose the form

| You want | Form | `entry` | Scaffold |
| --- | --- | --- | --- |
| A screen in the admin web shell, desktop first | web page (Module Federation remote) | `{ kind: 'addon-page', pageId }` + `pages[]` | `--kind app-page` |
| A screen on the phone / viewer, with native feel | native app (React Native plugin) | `{ kind: 'rn-plugin', native, web, hostApi, version }` | `--kind native-app` |
| Both, one codebase of server logic | one addon, two surfaces | the app is the plugin once built, the page until then | `--kind app-page --native` |
| A panel on one DEVICE's page | widget in the device's settings | none: not an app | see `dominevo-addon`, "A UI surface on a DEVICE page" |
| An existing screen the viewer already has | native route / hub web path | `{ kind: 'native', route }`, `{ kind: 'web', path, auth }` | hand-written entry |

```bash
dominevo develop scaffold addon my-app --kind native-app
dominevo develop scaffold addon my-app --kind app-page --native    # both forms
dominevo develop scaffold addon my-app --kind app-page             # the page alone
# add --target standalone [--directory <dir>] for an addon in its own repository
dominevo develop find-example native-app
```

Worked example: `packages/example-native-app` in `dominevo/addon-examples`
(`dominevo develop find-example native-app`). The whole mechanism, step by step, is
`docs/architecture/native-apps.md` in the server repository.

Rules of thumb: a page is the right form when the audience is the operator at a
desk and the UI is tables and forms from `@dominevo/ui-library`; a native app
when the person is on a phone, wants the viewer's navigation, gestures and
offline-ish feel, or the app belongs next to the camera views. Choose both when
the operator needs the full admin page and the phone needs a smaller one: the
same addon serves both and the data lives in the server half (a cap, or a
`ctx.dataPlane.proxy` route), never in either UI.

## 2. What each form can reach

| | Web page | Native app |
| --- | --- | --- |
| Runs | the admin shell, as a federated remote | the viewer (iOS, Android, web), `new Function` over the downloaded bundle |
| Hub reads | the shell's tRPC client | `useCapQuery` / `useCapMutation` / `useCapClient` from `@dominevo/viewer-kit` |
| Your own backend or HTTP route | `ctx.dataPlane.proxy` at `/addon/<id>/<prefix>/*` | the same route: `useHubUrl()` + `useAuthHeaders()` |
| UI building blocks | `@dominevo/ui-library` (singleton from the host) | `@dominevo/viewer-kit` and the host modules |
| Imports it may use | whatever the remote bundles; the host shares react, tRPC, react-query, ui-library | ONLY the host modules (below) and pure-JS dependencies, which are bundled |
| Native code | none | none: it can use only what the viewer binary already has |

The host modules a native app may `require`: `react`, `react-native`,
`react-native-video`, `expo-image`, `react-native-safe-area-context`,
`expo-linear-gradient`, `@tanstack/react-query`, `@react-navigation/native`,
`@react-navigation/native-stack`, `@dominevo/viewer-kit`; from host API 2 the
lazy `@react-native-async-storage/async-storage`, `expo-screen-orientation`,
`react-native-volume-manager`; from host API 5 `react-native-webview` (native
only); from host API 37 `react-native-svg` (`import { Svg, Path }`, by name and
from the root only); `dominevo-media-device` (screen brightness, an audio output
appearing or disappearing) only in a newer binary and only through `import()`, so an app without
it still opens. Anything else is a viewer release first. A native app reaches the hub only
through the kit: no `fetch` with a hand-made token.

Who sees the app: `adminOnly`, `roles`, `requiresFeature` (a feature a non-admin
must hold; the same feature must gate every cap method behind the app), and
`reach` (`hub`, `lan-only`, `node`). The UI hiding an app is never the access
check: gate the cap methods.

## 3. Host API versions (native)

The viewer implements a number (`HOST_API`; its current value is the `HOST_API`
type in `packages/viewer-kit/index.d.ts`, the types-only package `@dominevo/viewer-kit`).
A bundle declares the number it was built for twice: `entry.hostApi` (checked
before any download) and `export const hostApi` in the bundle (checked after
evaluation). Above the viewer's: the "update the app" screen.

- **Declare the lowest number that has what you use.** A higher one locks out
  viewers the app would have worked on. Versions are additive: a viewer at N loads
  1 to N.
- Rough map: 2 lazy modules, `DataList`, `DeviceControls`, `SettingsSchemaForm`,
  `useKitIsAdmin`; 3 `ScreenToolbar`; 4 `AppSections`; 5 admin surfaces
  (`StatusPill`, `StatTile`, `FormSheet`, `SecretField`, ...); 7 `Timeline`,
  `MediaViewer`; 8 the bottom-bar inset; 9 `useKitStorage`, `SegmentedTabs`;
  13 `KitScreenScroll`; 14 `Selector`; 15 shared files; 16 media sharing; 17 to 18
  test push / call helpers; 37 `useKitValueDrag`, `ClimateDial`, a filled
  `Sparkline`. The index file's `HOST_API` doc comment lists every step.
- An export newer than your declared number is guarded:
  `typeof kit.X === 'function'`, and the app degrades.
- The scaffold declares 4 (`AppSections`-era). Raise or lower it to match what the
  app imports, in ONE place: `PLUGIN_HOST_API` in `app-source.ts` must equal the
  `hostApi` export of `rn-app/index.tsx` (the generated bundle test asserts it).

## 4. i18n

- **The app's name** is a key, never literal text: `label: { key: 'apps.<id>', fallback: 'English' }`,
  with `apps.<id>` and `manifest.<id>.name` / `.description` in the addon's
  `i18n/en.json` and `i18n/it.json` (`files` of `package.json` includes `i18n`).
- **A page's strings** go through `createAddonI18n('<id>', { en, it })`
  (`src/i18n/`), `useT` from it.
- **A native app's strings**: `useT()` of the kit asks the viewer's catalog first
  and takes your fallback second; keep your own `en` + `it` table next to the app
  (the scaffold's `rn-app/i18n.ts`) and resolve it with `useKitLanguage()`.
  English plus at least Italian, no hard-coded text.

The scaffold's icon is a plain glyph. Draw a real one with the `dominevo-icon` skill.

## 5. Versioning and what a phone keeps (native)

A build is known by its bytes. `apps.listApps` carries the digest of every file
the entry names (`assets`), read by the hub from the file it serves, and the
viewer takes a new digest as a new build; `version` is then only what a person
reads. A hub that gives no digest leaves `version` as the build, so
`entry.version` MUST still change on every rebuild, even under an unchanged
package version. The scaffold's `readPluginVersion` does it: package version + a
hash of both bundles, `null` when the bundles are not built (the app is then not
declared, or, for `--native` page addons, falls back to the page).

A phone opens the copy it holds first, downloads a newer build in the
background and opens it at the next start. It keeps at most three copies per
app (the last one that stayed up, the one that runs, the next one), filed under
`<hubId>|<addonId>|app:<appId>`; a browser keeps one per
`<hubId>|<addonId>|<asset>`. A build the installed app cannot run (a higher
`hostApi`, a missing native module) is not downloaded. `listApps` is asked on
every listing, so a deploy of a rebuilt bundle reaches viewers without a code
change.

## 6. Build and test

```bash
npm run build         # server bundle (+ page remote) + build:app → dist/rn-app/index.{native,web}.js
npm test              # builds the plugin and evaluates it against a fake host
```

`dominevo-develop build-rn-plugin <entry> <outDir>` (also
`dominevo develop build-rn-plugin`, `--zod-english-only` to leave zod's other
languages out) is the one build: cjs, classic JSX with an
injected `React`, `import()` lowered, `let`/`const` lowered, host ids left as
`require`. Native and web are the same bytes.

**Test against a fake host, no viewer needed.** Build into a temp directory with
`buildRnPlugin`, wrap the bundle in a CommonJS factory file
(`module.exports = function (require, module, exports) { … }`), load it with
`createRequire` and call it with a `require` that answers only `RN_PLUGIN_HOST_MODULES` and throws the
viewer's `module <id> is not provided by this app` for anything else; assert the
ids it asked for, `typeof exports.default === 'function'` and
`exports.hostApi <= HOST_API`. Withhold a lazy module to see the message a binary
without it produces. Keep models and parsing free of host imports so a spec runs
them under node. A bundle that evaluates here is not proof for every binary: the
lazy modules are native code older binaries may lack.

Also check by eye: both languages, both themes, a phone width and a wide one,
and (admin pages) `ui:check` where the repository has it.

## 7. Deploy

`dominevo deploy <package>` ships what is BUILT: run `npm run build` first, and
the package `files` must include `dist` (and `i18n`). Prove it landed: ask the
hub for the apps and look for your id and the new `version`
(`apps.listApps`), then open the app on web and on a phone. A page addon also
needs its remote built and, for a standalone package, the utilities stylesheet
(see `dominevo-addon`).

## 8. Refusal paths — every one is a value, never a throw

| Screen | Cause | Look at |
| --- | --- | --- |
| "update the app" (`host-mismatch`) | `entry.hostApi` or the bundle's `hostApi` is above the viewer's | declared number vs the viewer's `HOST_API` |
| "could not open" (`network`) | the asset download failed or answered non-2xx: bundle not built or not shipped, wrong asset path, hub offline | the URL `/api/addon-assets/<addonId>/<asset>` (with `?sha256=<digest>` it answers 409 when the file is another build); the package `files` |
| "could not open" (`eval-error`) | the source threw, did not export an object, a numeric `hostApi` or a default component | viewer log `downloaded bundle did not evaluate` (an HTML first line means the URL did not serve the bundle) |
| the same, naming a module | the bundle `require`s an id outside the host registry (`not provided by this app`) or a lazy module the binary lacks (`not available in this build`) | the `error` field; the imports of the app |
| the same, from the error boundary | a screen threw while rendering | log `<appId> crashed while rendering` |
| no app in the drawer | `listApps` returned `[]` (bundles not built), the caller lacks the role or feature, or the cap is not in the manifest `capabilities` | `apps.listApps` as that caller |
| a rebuilt app is not picked up | `version` did not change | `readPluginVersion`; the version in the listing |

A system builtin's app bundle lives under `packages/system/assets/<id>/` and its
entry paths read `assets/<id>/...`: the hub serves a builtin only from there (D1203).

## Done-gate

```
APP DONE — <addon>, form <page | native | both>
scaffold:   <kind and flags used>
hostApi:    <number> = lowest with what the app imports; entry and bundle agree
i18n:       <en + it for the app label, the manifest and every string>
bundle:     <npm run build; the fake-host spec result>
listed:     <apps.listApps shows the id and the new version>
opened:     <web viewer + a phone, both themes>
access:     <role / requiresFeature; the cap methods gated by the same feature>
```
