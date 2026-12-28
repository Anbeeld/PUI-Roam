# File search

Read-only workspace file search and directory listing tools exposed under the `pui_files` namespace in code mode.

- `tools.pui_files__ls({path, ignored})` lists a workspace-relative directory. Omit `path` to list the workspace root.
- `tools.pui_files__find({query, path, glob, ignored})` recursively finds filenames containing a literal query (1–256 characters), optionally filtered by `glob`.
- `tools.pui_files__grep({query, path, regex, glob, ignored})` recursively searches UTF-8 text lines for a literal query or JavaScript regular expression (`regex: true`, 1–256 characters), optionally filtered by `glob`. Files over 512 KiB and binary files containing null bytes are skipped and counted in `omitted`. When directory metadata omits `size`, the file is opened and checked within the remaining byte budget. Trailing `\r` is stripped on CRLF lines, and matching lines longer than 500 characters are windowed around the match. Invalid regular expressions fail with an error.

Glob filters (`glob`) support `*`, `?`, and `**` against forward-slash relative paths (patterns without `/` match basenames).

Root and nested `.gitignore` files are read via the active workspace environment during traversal (supporting `#` comments, `!` negation, trailing `/` directory rules, leading/internal `/` anchoring, and `*`/`**`/`?` globs). Pass `ignored: true` to include gitignored entries.

All operations require an active workspace environment, stay inside the canonical workspace root, reject linked paths, and always skip symlinks, `.git`, `node_modules`, `.env*`, `.ssh`, `.aws`, `.npmrc`, and `*.pem`/`*.key`/`*.pfx` entries even when `ignored: true`. Results are capped at 5,000 scanned entries, 8 MiB of read text per grep, 100 matches, and 16,000 serialized output bytes.
