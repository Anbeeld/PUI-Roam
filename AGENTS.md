# PUI Roam repository instructions

## Purpose and boundaries

PUI Roam pairs Pi Roam's Coding app and Durable runtime with PUI's delegation, research, file search, model policy, session, goal review, usage, and workspace-control plugins plus targeted runtime patches. It does not maintain a Pi Roam fork or a custom desktop wrapper; users connect through Roam's native clients, a browser, or an installed PWA.

- Treat `package.json` as the source of truth for the release version (`version`) and exact pinned runtime and dependency versions (`@earendil-works/pi-roam`, `node`, `pi-web-access`, `@playwright/mcp`).
- Perform instance setup, updates, rollback, removal, standalone installation, and autostart changes through the repository CLI (`scripts/roam.js` via `npm run ...`). Do not document or introduce manual sequences that bypass plugin receipts, lock checks, or ownership markers.
- Keep managed plugins verified by SHA-256 receipts in `<managed-root>/.pui-releases/active.json`. Refuse to adopt an unmanaged named Pi with existing config or data, refuse to overwrite unmanaged standalone directories, and preserve user-modified or foreign autostart entries.
- Do not modify user projects, sessions, credentials, `models.json`, or unrelated plugins. Never log, print, or commit one-time owner sign-in links; preserve CLI output redaction on failures.
- Keep vendored upstream plugins (`plugins/jalco-ask`, `plugins/pi-roam-user-recovery`) and adapted upstream attributions (`plugins/pui-usage`, `plugins/pui-session`) faithful to their `UPSTREAM.md` and `LICENSE` notices. Do not edit vendored upstream code or docs without recording provenance.

## Architecture

- `scripts/roam.js` is the CLI entry point for `setup`, `start`, `restart`, `login`, `doctor`, `stop`, `update` (offline and `--auto`/`--wait-idle`), `self-update`, `rollback`, `remove`, `install:standalone`, `uninstall:standalone`, `autostart:enable`, `autostart:disable`, `autoupdate:enable`, and `autoupdate:disable`.
- `scripts/self-update.js` stages and verifies releases, swaps checkout or standalone runtimes, and coordinates rollback. `scripts/autoupdate.js` manages opt-in OS schedules and verifies their SHA-256 ownership markers.
- `scripts/lifecycle.js` and `scripts/archive.js` own `.pui-busy/owner.json` locking, SHA-256 plugin receipts, staged atomic swaps, archive membership verification, idle-wait auto-updates, rollback, and `.pui-releases/last.log`.
- `scripts/target.js` resolves named Pi targets (`--pi`, `PUI_ROAM_PI`, default `pui-roam`) and isolated directory targets (`PUI_ROAM_DIR`).
- `scripts/config-schemas.js` defines the schema validators for the six optional JSON files in `<managed-root>/config/`.
- `scripts/branding.js` orchestrates all PUI-owned runtime overlays in `node_modules/@earendil-works/pi-roam` (branding, icons, temporary agent access and approval routing, project sharing defaults, model visibility, usage footer hook, and OpenCode Go provider helper) with `.pui-original` backups and drift checks.
- PUI-owned runtime patches, managed state, optional config schemas, and icon generation are documented in `docs/patches.md` and its linked patch references. Keep patch-specific contracts in `docs/patches.md` (or dedicated `docs/*-patch.md` specs) rather than expanding this instruction file or duplicating patch internals in `README.md`.
- `scripts/standalone.js` and `scripts/autostart.js` own self-contained runtime copies (`.pui-roam-runtime` marker) and OS login autostart entries (SHA-256 integrity markers for Windows Startup VBS, macOS LaunchAgent, and Linux systemd user unit).
- `assets/icons/` contains the committed icon source (`logo.json`), generated PNGs/SVG, and macOS Icon Composer assets (`PUI-Roam.icon`, `Assets.car`). Do not edit installed copies inside `node_modules` as the source of truth; regenerate with `npm run generate:icons` and verify with `npm run check:icons`.
- `plugins/` contains all managed Pi Roam plugins. Plugins must remain environment-independent after desktop restarts by locating `<managed-root>/config/` relative to their installed `plugin.json` and resolving MCP modules via `PUI_ROAM_MODULES`, `<managed-root>/.pui-runtime.json`, or a verified standalone install.

## Development workflow

1. Trace the relevant CLI, lifecycle, plugin, and runtime-patch paths before editing.
2. For behaviorally significant or regression-sensitive changes (especially lifecycle, receipt/lock, runtime patches, permissions/authorization, config validation, compatibility, and failure-handling changes), add or update a regression test first and observe it fail. For purely cosmetic, copy, formatting, or documentation edits, do not add tests solely to satisfy this rule; update an existing assertion only when it intentionally covers the changed contract.
3. Make the smallest change that satisfies the target behavior while preserving ownership boundaries and rollback safety.
4. Update user documentation (`README.md`) when commands, requirements, or user-facing behavior change. Update `docs/patches.md` (and any dedicated `docs/*-patch.md`), `docs/components.md`, `docs/differences-from-pui.md`, and the affected `plugins/*/README.md` when plugins, patches, pins, or schemas change.
5. Run verification proportional to the change before declaring completion: run `npm test` for behavioral or integration changes, `npm run check:icons` for icon changes, and focused checks for low-risk documentation or copy edits.

Use Node.js standard-library APIs unless a new dependency is demonstrably necessary. Propagate CLI, validation, lock, and patch-assertion failures instead of reporting success after partial work.

## Verification

For behavioral, lifecycle, plugin, runtime-patch, config-schema, security, or regression-sensitive changes, run the complete Node test suite:

```bash
npm test
```

When touching icon artwork or icon generators, verify generated assets stay in sync:

```bash
npm run check:icons
```

For targeted plugin or script checks, run through `npm exec` so the bundled Node `26.15.1` is used (for example `npm exec -- node --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register --test tests/branding.test.js`). After pulling dependency pin updates, run `npm ci` before running tests. On Windows without symlink privileges (Developer Mode or elevation), upstream `pi-roam` test-server helpers that call `fs.symlink` may fail with `EPERM`; report those environment failures explicitly and never weaken or skip assertions to obtain a pass.

## Completion checklist

- Dependency pin changes in `package.json` are reflected in `package-lock.json`, `README.md`, `docs/components.md`, `docs/patches.md`, and affected patch docs.
- Runtime patches in `scripts/branding.js` and its overlay modules verify exact upstream anchors, survive re-application idempotently, fail doctor on drift, and restore `.pui-original` cleanly on `npm run remove`.
- Optional config changes update both the plugin parser and `scripts/config-schemas.js` so `doctor` stays in sync.
- Plugin additions or removals update `docs/components.md`, `README.md`, and any per-plugin `README.md`.
- Relevant validation passes with fresh output; any environment-blocked check is reported explicitly with its gap.
- Documentation contains real commands, valid relative links, and no unreplaced planning placeholders.

Do not commit `node_modules/`, local `.pui-roam/` directories, runtime logs, credentials, owner sign-in links, or `*.pui-original` backups.
