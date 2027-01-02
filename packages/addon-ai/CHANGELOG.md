# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The app the viewer downloads is about a fifth smaller: its bundle no longer carries white space

## [0.1.25] - 2027-01-01

### Added

- The "Home" chat settings are flagged for the settings page of the Chat app.

## [0.1.23] - 2026-12-30

### Fixed

- Chat: a swipe on the conversation, on the past chats or on the settings closes the keyboard.

## [0.1.22] - 2026-12-29

### Changed

- A home model is downloaded only when it fits above the free space limit of the models folder of its node, instead of a fixed share of the disk.

## [0.1.21] - 2026-12-29

### Changed

- Chat: each person can connect their own AI account (Claude, OpenAI, Gemini and others), choose its models and remove it. The section appears once the hub supports it.
- Each person can link an AI account of their own for their chats: the hub keeps the key in the keychain, uses it only for them, and shows when a key is refused or an account is used up
- An administrator's own AI account answers their chats too; removing an account also ends a chat that began meanwhile, and a person can always see and remove their accounts, also when they may not use the assistant any more
- Chat: a try again of a saved key says what happened to it, a key without credit says so, and a used up account is offered again when the hub asks it again
- Chat: a person the assistant is not turned on for is told that, not that the administrator turned personal accounts off

### Fixed

- A question asked while a home model is loading waits for it, and no longer makes the loading start again

## [0.1.20] - 2026-12-29

### Changed

- A model at home is downloaded by itself: saving or enabling a profile, or using one whose model is missing, starts the download of the model and its engine on the node, and the answer says how far it is
- The models to run at home say whether they fit the chosen node and why not, and one is recommended for each ability; the engines are managed by the new capability ai-engines
- Chat says when the model is still being prepared
- Each node downloads its own engine and models and needs internet access for it: the hub no longer passes model files on, and a download that cannot reach the address says why
- The Chat says the name of the model that looks at your photos when the one answering cannot

### Fixed

- Two models at home that see pictures no longer share one projector file on a node
- A download at home that was cut off or arrived damaged is never taken for a good model
- Removing a model at home that is waiting or whose engine is being downloaded stops it at once, and a custom model that failed no longer leaves its error behind
- A download of a model leaves 5 GB or 5 % of the disk free, and what an interrupted download left is removed first
- A model already installed is kept after the update: its files are recognised and not downloaded or judged again
- A downloaded model file that is not the expected one is not downloaded again at every use, only when the profile is saved or the model is installed
- An engine that starts with the hub also starts when its node comes up later
- Chat: add photos to a message, taken or chosen from the library; the photo is shrunk on the device and loses its place and other details, and the chat says who looks at it (needs the updated viewer)

## [0.1.19] - 2026-12-29

### Changed

- Chat: choose who answers each chat and who usually answers new ones, with the reason when a model cannot; each answer says which model wrote it and when data of the home was left out; the permission to send data of the home is seen and taken back in the settings of Chat

## [0.1.18] - 2026-12-28

### Changed

- Chat says it when the model chosen for a chat is not available.
- A quota and the mark of a server at home stay with that server: they no longer follow it to an online address
- Pictures that were off before need a passed test before they can be switched on for a model known to read text only
- The chat of a model that neither its server nor the hub's list knows stays off until its test passes
- The home permissions and the daily limit can be changed whatever the state of the models in Automatic, and a change of theirs never allows an online model
- A save of the AI settings made on an older page is refused, so a permission another administrator took away meanwhile never comes back

## [0.1.17] - 2026-12-28

### Added

- Models have abilities (chat, pictures): each says whether it was declared, read from a list or tested, and can be tested from the API
- Automatic is an ordered list of models: when one takes no more requests, or a model at home does not answer, the next one answers
- A provider account says whether it may use what it is sent; people are asked again when that changes
- A provider account can have a quota, or be used for its free quota only: it then stops at the declared limit
- A server at home that forwards a model to an online service can carry the mark and the quota of an account

### Changed

- The daily limit of tokens per person now counts online models only; a limit already set is kept
- One yes covers all the online models a question may use; a new or changed one is asked for again
- An app that does not name the online models a person accepted is answered by one of them at most, and every answer says which model gave it

## [0.1.16] - 2026-12-28

### Added

- Chat: your chats stay on the phone, with a list to search, rename, copy and delete them, and any of them can be opened again; only with a version of the viewer app that deletes them when another person signs in or the hub is removed

## [0.1.15] - 2026-12-28

### Changed

- The app can be offered in a stable and a beta build, and says which parts of the phone app it needs.

## [0.1.14] - 2026-12-28

### Changed

- Chat: for what is only done by hand, such as a siren, it names the page of that device and no other place of the app
- Chat: a press on the picture of a camera opens that camera, live or at the moment the picture was taken

## [0.1.13] - 2026-12-28

### Changed

- Chat: ask to see a camera and its picture is shown in the answer, with when it was taken, or why there is none; up to four at once, only cameras the person may see
- Chat: what it cannot do is said plainly, with where in the app it is done; it no longer offers to do what is only done by hand, such as a siren or a lock

## [0.1.12] - 2026-12-27

### Added

- The Chat app can propose a change of the home (switch a light or a switch, move a blind, set a thermostat, run a scene or an action): each one is a card the person confirms or declines, at most three in an answer, and nothing changes before the yes.
- Chat: lights and switches in an answer have a switch that acts at once on the person's own tap.

### Changed

- Chat: a question about the home is answered from what a function read in that answer; the weather and energy boxes, the numbers, the provider's name and the home data sheet are tidied.

## [0.1.11] - 2026-12-27

### Changed

- Chat: the model can read the home to answer, with the permissions of the person who asks. A model online gets nothing of the home before the person agrees
- Chat: while it answers you see what is being looked at in your home, and the result is shown as devices, figures or a table
- Chat: the line above the conversation names the online service that answers. Your permission to send it home data covers earlier answers too, says what is sent and for how long, and can be taken back there
- Chat: the answer names what could not be read in your home, such as a device that is offline, and never calls it fine
- Chat: things in your home are found by the words people use, with the room or the kind ("the garage door", "kitchen light"); when nothing fits, the closest names are offered
- Chat: an online service that refuses a question with functions gets it once more without them, and a question that is too long no longer counts as such a refusal

## [0.1.10] - 2026-12-27

### Changed

- Chat: answers are drawn with headings, lists, quotes, code with its own Copy, and tables; a wide table opens on the whole screen with search, and a link shows its address before it opens. A new chat starts empty.

## [0.1.9] - 2026-12-26

### Added

- Chat: a new app in the viewer to write with the assistant, for the people who may use it; text only, and closing it forgets the conversation. When a limit is reached it says which one and when it starts again

## [0.1.8] - 2026-12-26

### Changed

- A default AI model that is missing, switched off or without a provider is reported with the reason, cannot be chosen, and raises one alert the first time a feature gets no answer because of it
- An AI profile left without a provider by an old version is linked again at the start when exactly one saved provider is the same connection and no key is involved
- People can hold a conversation with the hub's model from an app: the answer arrives as it is written, stops when the person stops it or leaves, follows the same permission, consent and limits as the other requests, and nothing of it is stored or logged; text only, and not for models that run on a node
- Test chat: a provider that fails in the middle of an answer is shown as an error, not as a short answer, and a stalled answer is told to stop
- Apps for people: a request that is stopped, cut or fails without a reported token count now counts the most it could have written against the person's day, and one that never reached the model counts nothing
- Chat with the hub's model: a question sent after a stopped or failed answer no longer breaks the conversation on local models that want the turns to alternate
- A limit reached by a person says which one it is, the requests of a minute or the tokens of a day; an outage that a service reports only after a long wait counts against the day
- The alert about a broken AI default closes by itself when a restart finds the default working again

## [0.1.7] - 2026-12-24

### Changed

- The values of a provider's extra HTTP headers are stored in the keychain and never shown again; existing plain values move there at the next start
- AI provider header values: a keychain that was locked at start is retried at the next provider read or save, a header whose value cannot be read is refused instead of saved empty, and the assistant policy answers while a header is unreadable

## [0.1.6] - 2026-12-24

### Changed

- People can ask the hub's model from an app (write, rewrite, translate, fill a small form) once an administrator picks a profile for them under AI assistant; an online service needs the administrator's switch and the person's own consent, each person has a rate, a concurrency and a daily bound, and no text is logged or stored
- Model process output is logged more narrowly: Apple Foundation Models failures by code and size only, and a llama-server started with a verbosity flag has its output withheld because it quotes prompts
- Apps for people: the permission for an online service now belongs to one destination (profile, provider type, address). A profile pointed at another address is not served until an administrator turns the switch on again; a hub that had it on must turn it on once more.
- Apps for people: the online-service permission is given only for the address the administrator was shown, covers the profile's extra headers, and is removed (not paused) when the profile points elsewhere, so going back to the old address asks again
- Apps for people: a save of the online-service switch is refused when anything it was shown for changed meanwhile (the extra headers included), a save is never overwritten by the hub withdrawing an old permission, and a run stops before asking the model a second time once the permission is gone
- An online permission for the assistant also follows the query and the user in the model's base URL; a stored permission the hub cannot read counts as none instead of blocking the settings

## [0.1.5] - 2026-12-04

### Changed

- The on-device language model helper is rebuilt under the Dominevo name.

### Removed

- Removed the addon's one-time data migrations; a fresh install builds the end state directly and old ledger rows stay inert

## [0.1.4] - 2026-12-02

### Changed

- LLM profiles now run on a provider (a cloud account or a local server) with a model and parameters; existing profiles are migrated, keys move keychain to keychain
- The profile kind declares the provider-and-model widget the admin draws.

## [0.1.3] - 2026-11-30

### Changed

- The addon name and description are translated; Italian included

## [0.1.2] - 2026-11-30

### Changed

- The AI profile and chat settings are available in Italian.

## [0.1.1] - 2026-11-28

### Changed

- Models, the trainer and the benchmark clips are now fetched from the Dominevo Hugging Face repos (Dominevo/dominevo-models, dominevo-trainer, dominevo-bench-clips)
- Imports the Node-only helpers it uses from @dominevo/types/node; no behaviour change

## [0.1.0] - 2026-11-28

### Changed

- Renamed to Dominevo: the package is now published as @dominevo/addon-ai, restarting at version 0.1.0.

## [0.4.185] - 2026-11-26

### Changed

- Rebuilt against updated dependencies.

## [0.4.184] - 2026-11-21

### Changed

- Rebuilt against updated dependencies.

## [0.4.183] - 2026-11-19

### Changed

- An instance's on/off switch is read from the hub registry row, and moved there from the record on first boot

## [0.4.182] - 2026-11-08

### Changed

- No operator change: the legacy profile rows the migration is tested against now live in a replay seed

## [0.4.181] - 2026-11-08

### Changed

- LLM profiles of every provider kind list again: the profile now reports its stored kind, so the integrations page no longer fails on a hub with several LLM providers

## [0.4.180] - 2026-11-07

### Changed

- AI profiles are integration-instances records now: the llm capability no longer carries profile CRUD, test or raw-secret migration methods.

## [0.4.179] - 2026-11-06

### Changed

- Rebuilt against updated dependencies.

## [0.4.178] - 2026-11-06

### Changed

- LLM profiles are now instances of the llm function cap (their kinds, test and key handling served through integration-instances); a one-time migration moves leftover flat profile rows and plaintext keys into the keychain
- An LLM profile's on/off switch now goes through the shared instance switch, so it changes only the enabled flag and works while the keychain is locked

## [0.4.177] - 2026-11-05

### Changed

- AI chat retention settings are declared on the cluster hook; the form and stored values are unchanged.

## [0.4.176] - 2026-11-02

### Changed

- A per-call reasoning effort beats the profile's on the openai-compatible wire
- Reasoning effort now reaches Anthropic (thinking), Google (thinking budget) and OpenAI reasoning models; the model list reports which models think

## [0.4.175] - 2026-11-01

### Changed

- Declares the minimum Dominevo server it needs; the Addons page shows a held update as requires server >= X

## [0.4.174] - 2026-10-29

### Changed

- Forgetting a node removes the local and Apple LLM profiles bound to it

## [0.4.173] - 2026-10-28

### Changed

- An AI profile can turn the model's thinking off or set its effort

## [0.4.172] - 2026-10-28

### Changed

- AI model lists: an Anthropic list that answered HTTP 400 is retried at the default page size, a base URL typed without /v1 or with a pasted /models works, and local servers (Ollama, llama.cpp, LM Studio) list their models even from a bare host.

## [0.4.171] - 2026-10-27

### Changed

- Rebuilt against updated dependencies.

## [0.4.170] - 2026-10-27

### Added

- AI: AI addon for Dominevo — the `llm` collection provider (cloud, LAN, and dominevo-managed local llama.cpp profiles) plus the per-node `llm-runtime` managed executor.
- Provides the addon AI.
