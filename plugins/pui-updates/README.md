# PUI Roam updates

Pi owners can open **Settings → This Pi → PUI Roam updates**. The server checks owner access before sharing status or accepting any action.

Choose **Check for updates** to compare the installed version with the latest stable release. **Update now** becomes available when a newer release is found and maintenance is idle. The plugin launches the managed self-update CLI as a detached process. It waits for idle time before briefly restarting the server. Local custom plugins and user data are preserved. Reopen the sheet after reconnecting to see the latest recorded update outcome.

**Automatic updates** are off by default. When enabled, the running server checks every 24 hours by default and starts an update only for a newer release when maintenance is idle. The owner contract accepts whole intervals from 1 to 168 hours. The setting and interval persist in the plugin database. The timer starts afresh on server startup or a settings change and runs without an open browser, cron, or systemd. Turning it off cancels future checks, leaving any update already launched to finish.

The updater needs a managed installation with its CLI, update tools and network access. It locates the application through `PUI_ROAM_MODULES`, the managed runtime pointer, or the owned default standalone installation. The detached process runs independently of the Roam process. Service managers and containers must allow it to keep running during a server restart.
