# Core apps

The bundles and drawer entries of the core apps of the viewer: Calendar and
Intercom. This addon carries no capability of its own beyond `app-source`;
the calendar and the walkie plane keep their data and permissions in the
builtins that own them. It is installed on every hub and cannot be removed.

An app is listed only once its real screens are built into the bundle
(`src/core-apps.ts`, `ready`). Calendar is ready (`src/apps/calendar/`);
Intercom is not, so the addon declares nothing for it.
