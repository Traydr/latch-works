# Latch Works

A TypeScript pnpm workspace with a desktop app in Blood. Under `apps/`: `pane-view` is the web viewer;
`oriel-blood` is Oriel, the desktop app, with its View, Tidy and Sync modes (read its `AGENTS.md`
first); `oriel` is the Rust app it replaces, on GPUI (`docs/runbooks/oriel.md`);
`gather-box` is a Chrome extension; `lockstep-cli` is the sync CLI; and `showcase` is the Astro
site. The domain vocabulary is in `CONTEXT.md`; decisions, plans and runbooks go in `docs/`.

- Work on Oriel goes in `apps/oriel-blood`. `apps/oriel` is frozen
  (`docs/adr/0003-oriel-moves-to-blood.md`): change it only for a bug that could lose or damage the
  owner's files, or when asked. Do not delete it: the port reads its conformance vectors, and on a Mac
  the libraries its `xtask` fetches.
- `vendor/` is copied from the Shutter repo and `tools/oxlint/anti-slop` is a vendored lint plugin:
  do not edit them here.
- `tools/conformance` is the harness the packages' tests use to write the conformance vectors that
  both Oriels' tests read.
- The local archive is the source of truth. Document any command that mutates archive data,
  PostgreSQL state or object storage.

## Checks

- `pnpm check:all` builds, formats, lints, typechecks and runs Knip, but no tests. It rewrites files
  through `pnpm format`, so inspect the diff.
- `pnpm test` runs the Vitest suites. It does not cover Oriel: that is `blood check` and `blood test`
  in `apps/oriel-blood`, and `pnpm oriel:check` for the Rust app.
- `pnpm e2e:pane` is the final check before a PR is ready: Playwright on Pane View against the local
  compose stack (`docs/runbooks/e2e.md`).
- CI covers only the typecheck, the shared packages' tests and Rust formatting, so run the rest
  locally.

When the Rust Oriel does need a fix, build and test only the crate you are changing: in `apps/oriel`,
`cargo test -p oriel-core-domain`, the package being `oriel-` and the folder's name under `crates/`
(`oriel` for `app`, `xtask` for `xtask`). A test build of the whole workspace links every test
program again and writes about 2 GB to disk after each edit, against about 0.1 GB for one small
crate. Run `pnpm oriel:check` once, when the change is finished, since it also covers the crates
that depend on yours; run it again only if it failed or you changed Rust code after it.

## Committing tests

Write whatever tests you need to prove your change works, but committing a test is a separate
decision: commit one only when explicitly asked, or when it pins a feature's behavior that is worth
keeping (ordering rules, sync invariants, parser output). Do not commit tests for one-off bug fixes,
configuration choices, or the absence of something. Prefer tests that exercise real dependencies and
assert on output over tests that mock a module's collaborators and assert on calls.
