---
id: D1213
title: The default Alexa skill is resolved from the enabled skills, not from the literal id export-alexa
status: accepted
date: 2026-12-22
supersedes:
amends: D1046, D1047
applies-to:
  - packages/addon-export-alexa/src/instance-routing.ts
  - packages/addon-export-alexa/src/token-instance.ts
  - packages/addon-export-alexa/src/alexa-settings.ts
---

## Context

D1046 gave the un-segmented URLs to "the default skill" and D1047 made a link that names no
instance the default skill's. Both were written when the default skill was the one with the id
`export-alexa`. A skill created on a fresh hub has a minted id (`alexa-skill-<hex>`), and the shared
public Lambda serves every hub, so it never names an instance. Three checks, each keyed on the
literal id, then refused the one skill of such a hub, one behind the other: the route fallback
answered 404 `unknown_skill_instance`; the public-mode exemption from the ingress token covered only
`export-alexa` (401 `invalid_ingress_token`); and a token naming no instance was served only by
`export-alexa` (`token-instance-unstated`). Account linking failed on every new hub (planning#1469).

## Decision

The default skill is one pure function over the configured skills (`resolveDefaultSkill`): an enabled
`export-alexa`; a configured but DISABLED `export-alexa` means no default (`default-skill-disabled`:
off means off, its links are never served by another skill); and only on a hub with no `export-alexa`
record (fresh, or deleted; nothing seeds one) the only enabled skill; else the only enabled skill in public mode; else none,
with a named reason (`no-enabled-skill`, `ambiguous-default-skill`). It is evaluated at every
request, never cached: skills are enabled and disabled at run time. The route fallback, "a token
naming no instance is served here", the un-segmented URLs of the setup block and the section order
all ask it. An explicit path id still never falls through. A token that names an instance keeps
strict matching. A public skill never requires the ingress token, whatever its id, so a later-added public skill no
longer asks for it either: the user's sign-in token is what authenticates it, as for the first skill.
A new skill still
starts with the enforcement on, so it applies when the skill is switched to custom.

The literal id stays where it is an identity, not a rule: the legacy ledger keys, the device-details
contribution id, and `instance=export-alexa` meaning "no instance" on the wire. The OAuth
descriptor lists every running skill except `export-alexa`, so `instance=<minted id>` keeps working.

## Consequences

A hub with two enabled skills and no `export-alexa` where none, or more than one, is public refuses
requests that name no instance, and logs why; naming the instance (path or ingress header) is then
required. An enabled custom `export-alexa` next to a public skill still wins the default (as before).

## Enforcement

`default-skill-chain.spec.ts` runs broker-link, lwa-tokens and a directive through the real routes on a
fresh and an upgraded hub; reverting any one of the three fixes fails it.
