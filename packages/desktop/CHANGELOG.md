# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The setup window hides the hub address and port unless Manual is chosen, shows the real default agent name, and names the right place on the hub to pair
- The agent starts with a generous default heap ceiling (RAM/4 between 1.5 and 4 GB; DOMINEVO_AGENT_HEAP_MB overrides)
- The agent app now takes its Node launch arguments (heap ceiling, allocator) from the server closure instead of a built-in formula
- Install update & restart now quits and relaunches on the new version instead of only hiding the window.
- The app publishes its version and update state to its node and installs a downloaded update when the hub asks.
- macOS: the desktop app now re-asks the native updater when a downloaded update was never staged, and logs why an install request or a quit install did nothing
- The desktop shell force-kills a node that outlives an update restart, recording the last child output and a stack sample.
- The desktop app can use the Mac's Touch ID passkeys on a signed build, asks which passkey when several are saved, and keeps single sign-in popups inside the app while opening other links in your browser
- macOS: the agent app no longer stays without a node after a server update restart: a desktop update the native updater has not staged is no longer installed (the refused quit left the shell believing it was quitting), and a quit that does not happen is recovered
- The desktop app installs the third-party versions its release was tested with, so a package published after the release cannot enter the bundled server
- The desktop app icon is now the light Dominevo mark.
- The viewer app suggests the hubs it finds on the local network on the page where you pick a hub; one click fills the address, and a Search again button re-runs the search
- The desktop viewer serves its own bundled viewer from a privileged scheme, with a shell-run sign-in window and per-hostname certificate pins; old hub lists migrate once.
- Framed hub apps (Admin, ESPHome Builder, addon pages) can open inside the desktop shell in a hub-session view, one sign-in session per hub
- Dominevo Viewer opens straight into the viewer: the hub is chosen on its sign-in page, and the app can show its version and install an update from inside
- Dominevo Viewer: a hub whose certificate authority changed can be reviewed again, by forgetting its certificate from the viewer's sign-in page
- Dominevo Viewer tells a changed hub certificate apart from a cancelled trust dialog
- The agent app no longer freezes behind a modal dialog (update-ready and start failures are notifications), installs a downloaded update when it quits, and the viewer sign-in always finishes (cancelled after 5 minutes).
- The macOS sign-in window is a normal closable window, a hung sign-in times out as failed, and the viewer can cancel a pending sign-in
- Shell app views that open a second page after sign-in (ESPHome Builder, series scraper) no longer close with ERR_ABORTED
- The viewer app updates its own screens from the hub it is connected to, with a rollback if the new screens do not start.
- The viewer window can save a hub file itself, signed in, through the system save dialog (the viewer has to ask for it; a framed app saves a file opened on its own hub); the window can leave Ctrl+R and Ctrl+W to a terminal on Windows and Linux when the viewer asks

### Fixed

- The desktop app now quits cleanly on SIGTERM/SIGINT and force-kills a node that announces shutdown but never exits, with a trail in shell.log
- When the agent crashes, shell.log keeps its last error lines next to the exit code
- Viewer: the certificate trust page now stays up until you accept it, and accepting the certificate pins it and connects instead of showing 'unreachable'
- The Mac app is signed again: the server files inside it no longer point at the machine that built them.

## [0.1.0] - 2026-10-27

### Added

- Dominevo Desktop: Dominevo — single desktop app (hub or agent, chosen at first run).
