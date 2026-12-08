# AGENTS.md — zylos-browser engineering conventions

This file binds every agent (Claude, Codex, or any other) that develops,
reviews, or releases in this repository. CLAUDE.md points here. Extend it
with component-specific rules as the project grows, but do not remove the
Release Process section below.

## Project Conventions

- **ESM only** — `import`/`export`, never `require()`. `"type": "module"` in package.json
- **Node.js 20+** — Minimum runtime version
- **Conventional commits** — `feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`
- **All config in `~/zylos/components/browser/config.json`** — never committed; code is disposable, data is permanent
- **English for code** — Comments, commit messages, PR descriptions, documentation

## Release Process (hard gate)

Version bumps happen **only in a dedicated release PR** — feature PRs carry
source + tests + CHANGELOG entries under `## [Unreleased]`, never a version
change. The release PR must update **all four files in the same commit**:

1. **`package.json`** — Bump `version`
2. **`package-lock.json`** — Run `npm install` after bumping package.json to sync the lock file
3. **`SKILL.md`** — Update `version` in the YAML frontmatter to match. zylos-core registers the installed version from this field and uses it to decide upgrades; a stale value causes repeated upgrade prompts
4. **`CHANGELOG.md`** — Convert the `## [Unreleased]` section into a `## [X.Y.Z] - YYYY-MM-DD` entry ([Keep a Changelog](https://keepachangelog.com/en/1.0.0/) format)

Version bump commit message: `chore: bump version to X.Y.Z`

After merge, create a GitHub Release with tag `vX.Y.Z` from the merge commit.

Run `test/release-consistency.test.js` to check the versions in the working
tree. Review the release PR and its commit to verify the dedicated PR and
same-commit requirements. Keep the permanent negative controls for the
version check.

## Architecture

- `src/cli.js` provides the `zylos-browser` command.
- `src/lib/analyzer.js` analyzes browser task results and extracts site learnings.
- `src/lib/browser.js` handles browser automation and CDP connections.
- `src/lib/config.js` loads and saves component configuration.
- `src/lib/display.js` manages the virtual display, Chrome, and noVNC.
- `src/lib/errors.js` defines browser error types.
- `src/lib/knowledge.js` stores and retrieves site knowledge.
- `src/lib/sequence.js` validates and runs browser sequences.
- `hooks/post-install.js`, `hooks/pre-upgrade.js`, `hooks/post-upgrade.js`,
  and `hooks/pre-uninstall.js` handle component lifecycle operations.

## Testing

- All test files must end in `.test.js`. Put helper scripts and fixtures in
  `test/helpers/` or `test/fixtures/`, without the `.test.js` suffix
- `npm test` and other test commands must explicitly match test files. The
  scaffold uses `node --test test/*.test.js` (shell expansion, compatible with
  Node.js 20). Extend the matching rules to cover subdirectories when adding
  nested tests so the command runs tests and excludes fixture scripts.
- The release-consistency gate (above) ships with the scaffold and must stay
- Use invalid inputs or controlled fixtures to verify that tests catch a
  regression. Keep product source intact during test execution.
- **Tests never ship to users.** zylos installs components from the GitHub
  source archive, and `.gitattributes` marks `test/` (plus any `__tests__/` or
  `*.test.js`) `export-ignore`, so tests and fixtures are left out. Users' security
  scanners must not find fake tokens or mock binaries in an installed
  component. Keep that file; do not remove its rules
- Put all tests, helpers and fixtures under `test/`. Runtime code (`src/`,
  `scripts/`, `hooks/`) must never import, spawn or read anything in it; only
  `npm test` and dev tooling may
- After adding or moving test files, check the archive:
  `git archive HEAD | tar -t | grep -E '(^|/)(test|__tests__)/|\.test\.js$'`
  must print nothing
