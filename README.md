<p align="center">
  <img src="apps/oriel/assets/oriel-icon.png" alt="Latch Works" width="120" />
</p>

<p align="center">
  <strong>Keep a personal media archive under your own latch.</strong><br/>
  <sub>Collect galleries from the browser, browse them on the desktop, push them to a private web viewer you own.</sub>
</p>

<p align="center">
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/runbooks/lockstep.md">Lockstep runbook</a> ·
  <a href="apps/showcase">Showcase site</a> ·
  <a href="docs/latch-works-brand-kit.md">Brand kit</a>
</p>

<p align="center">
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-7-blue?logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://pnpm.io/"><img src="https://img.shields.io/badge/pnpm-workspace-F69220?logo=pnpm&logoColor=white" alt="pnpm" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-green.svg" alt="License: MIT" /></a>
</p>

# Latch Works

Latch Works is a private workshop for a personal media archive: a Chrome extension that collects, a native desktop app that reads and tidies, a sync client that pushes, and a web viewer that serves it all back to you on any device.

The local archive is the source of truth. Nothing is public, nothing is inferred from a cloud service. Remote access is explicit, authenticated, and read-only. Lockstep is the only write path.

The names follow a window-and-access metaphor: the latch controls access to the archive, Oriel and Pane are the desktop and web viewing surfaces, the Box collects incoming media, and Lockstep keeps local and remote in step. The [brand kit](docs/latch-works-brand-kit.md) has the full vocabulary.

<table>
<tr>
<td width="50%" valign="middle">

### View the archive anywhere

Pane View is a private web viewer for the synced archive. Galleries, videos, and comics on desktop, tablet, and phone. TanStack Start, PostgreSQL, S3, signed renditions via Shutter.

</td>
<td width="50%">

<img src="apps/showcase/public/screenshots/pane-view/gallery.png" alt="Pane View gallery grid" width="100%" />

</td>
</tr>
<tr>
<td width="50%">

<img src="apps/showcase/public/screenshots/oriel/view-viewer.png" alt="Oriel's View mode viewer" width="100%" />

</td>
<td width="50%" valign="middle">

### Read it locally, first

Oriel is the desktop app, native and written in Rust, with three modes. View, the gallery for local images, videos, and comics that began as Frame View, is where the UX gets decided: whatever feels right here gets ported to Pane View, not the other way around. Tidy (once Glazier) finds duplicates and converts files to the archive formats, with every change undoable.

</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Sync on your terms

Lockstep plans and pushes archive changes to Pane View. Use Oriel's Sync mode, with profiles, encrypted token storage, and run history, or the scriptable CLI over the same engine. Your pick.

</td>
<td width="50%">

<img src="apps/showcase/public/screenshots/oriel/sync-plan.png" alt="A sync plan in Oriel's Sync mode" width="100%" />

</td>
</tr>
<tr>
<td width="50%">

<p align="center"><img src="apps/showcase/public/screenshots/gather-box/sidepanel-active.png" alt="Gather Box side panel on a supported page, ready to download" width="60%" /></p>

</td>
<td width="50%" valign="middle">

### Collect from the browser

Gather Box downloads image galleries and story PDFs from supported sites straight into inferred local folder structures, ready for the next scan.

</td>
</tr>
</table>

---

## How it works

```
Gather Box downloads a gallery
  -> lands in the local archive as an inferred folder structure
  -> Oriel's View mode reads it directly off disk
  -> Lockstep scans the tree and builds a sync plan
  -> plan: read-only diff of local vs remote
  -> push: originals to S3, metadata to PostgreSQL
  -> Pane View serves it back, authenticated and read-only
  -> Shutter signs thumbnail and preview renditions on demand
```

The scan, sort, and plan logic all live in `packages/`. The Lockstep CLI uses them directly and Pane View uses the shared media types and sync API; Oriel ports them to Rust, and conformance vectors written by each package's tests hold its ports to the same answers, so a sorting rule changes everywhere or a check fails.

---

## What's in the repo

| Name | Path | What it does |
| --- | --- | --- |
| Pane View | [`apps/pane-view`](apps/pane-view) | Private web viewer for a synced archive. TanStack Start + PostgreSQL + S3. |
| Oriel | [`apps/oriel`](apps/oriel), [`apps/oriel-blood`](apps/oriel-blood) | The desktop app, in three modes. The released one is in Rust on GPUI and [frozen](docs/adr/0003-oriel-moves-to-blood.md); its successor in Blood is where it is developed. **View** (once Frame View) is the gallery for local images, videos, and comics; PDF reading is [planned](docs/plans/040-frame-view-pdf-spike.md), not shipped. **Tidy** (once Glazier) audits and tidies the local archive: exact and similar duplicates, sound, conversion to AVIF and MP4, with holding and undo. **Sync** (once the Lockstep desktop app) plans and pushes to Pane View with profiles, encrypted tokens, and run history. |
| Gather Box | [`apps/gather-box`](apps/gather-box) | Chrome extension that downloads galleries and story PDFs into local folder structures. |
| Lockstep CLI | [`apps/lockstep-cli`](apps/lockstep-cli) | Scriptable `plan` / `push` / `prune` / `verify` / `doctor`. npm package `@latch-works/lockstep`. |
| Showcase | [`apps/showcase`](apps/showcase) | Astro product site and MDX docs: pages, screenshots, getting-started guides. |

### Shared packages

| Package | Path | Role |
| --- | --- | --- |
| `@latch-works/media-domain` | [`packages/media-domain`](packages/media-domain) | Media types, path helpers, natural name order |
| `@latch-works/sync-protocol` | [`packages/sync-protocol`](packages/sync-protocol) | Pane View's sync API: request and response schemas, content types, object keys |
| `@latch-works/lockstep-core` | [`packages/lockstep-core`](packages/lockstep-core) | Headless sync engine behind the Lockstep CLI (archive scan, sync plan, push, prune), which Oriel's Sync mode ports to Rust |
| `@latch-works/media-format` | [`packages/media-format`](packages/media-format) | Archive format policy for stills and the AVIF and GIF-to-MP4 encoders, used by Gather Box |
| `@latch-works/conformance` | [`tools/conformance`](tools/conformance) | The conformance-vector harness the packages' tests use to write the vectors Oriel's Rust tests read |
| `@shutter/client`, `@shutter/protocol` | [`vendor/`](vendor) | Shutter's client and protocol, vendored from the Shutter repo for Pane View; not edited here |

---

## Install

Requires Node.js 26 and pnpm 12. Node 26 no longer ships Corepack, so install it first (`npm install -g corepack && corepack enable`). Oriel additionally needs Rust (rustup installs the pinned toolchain) and Xcode's command-line tools; its [runbook](docs/runbooks/oriel.md) has the rest. Pane View additionally needs PostgreSQL, S3-compatible storage, and Shutter access for signed renditions.

```bash
pnpm install
```

Workspaces read the shared and vendored packages from source, so nothing needs building first. The full workspace check builds everything, formats, then runs lint, typecheck and knip (tests are `pnpm test`):

```bash
pnpm check:all
```

---

## Commands

### Run an app

```bash
pnpm --filter @latch-works/pane-view dev       # Pane View  → http://127.0.0.1:3000
pnpm --filter @latch-works/showcase dev        # Showcase   → http://127.0.0.1:3100
ORIEL_DATA_DIR=<scratch folder> pnpm --filter @latch-works/oriel dev   # the frozen Rust Oriel; never without the folder
pnpm --filter @latch-works/gather-box build    # Gather Box → dist/, load unpacked in Chrome
pnpm --filter @latch-works/oriel bundle        # Oriel.app, in apps/oriel/target/release/bundle
```

Oriel is built from source and unsigned. In `apps/oriel`, `cargo run -p xtask -- dmg` makes its
DMG and `cargo run -p xtask -- package windows` its Setup.exe on Windows; the
[runbook](docs/runbooks/oriel.md) has each OS's prerequisites and how to open an unsigned build.

### Sync

`plan` is read-only. It scans the source tree and prints what *would* change:

```bash
pnpm --filter @latch-works/lockstep start plan --source "/path/to/archive"
```

`push` writes to a running Pane View instance:

```bash
export LOCKSTEP_API_URL="http://127.0.0.1:3000"
export LOCKSTEP_API_TOKEN="your-sync-token"
pnpm --filter @latch-works/lockstep start push --source "/path/to/archive"
```

`pnpm --filter @latch-works/lockstep start` with no arguments opens an interactive wizard when run on a TTY. Full reference: [`apps/lockstep-cli/README.md`](apps/lockstep-cli/README.md) and the [runbook](docs/runbooks/lockstep.md).

### Repo checks

```bash
pnpm lint:all    # Runs both Biome and Oxlint with the Anti-slop plugin
pnpm test        # Tests in all packages
pnpm typecheck   # tsc across all packages
pnpm knip        # Unused files, exports, dependencies
pnpm oriel:check # Oriel's Rust workspace: cargo fmt, clippy and tests
```

---

## Documentation

| Doc | Description |
| --- | --- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System architecture and the Shutter delivery model |
| [`docs/runbooks/lockstep.md`](docs/runbooks/lockstep.md) | Lockstep operations runbook |
| [`docs/runbooks/oriel.md`](docs/runbooks/oriel.md) | Oriel: building, running and packaging it; what each Tidy action does to the archive, holding, undo |
| [`docs/runbooks/oriel-builds.md`](docs/runbooks/oriel-builds.md) | Oriel's build times and disk writes, and the optional Kache build cache |
| [`docs/runbooks/oriel-windows.md`](docs/runbooks/oriel-windows.md) | Oriel on Windows |
| [`docs/adr/`](docs/adr) | Architecture decision records |
| [`docs/latch-works-brand-kit.md`](docs/latch-works-brand-kit.md) | Naming, tone, and product vocabulary |
| [`apps/showcase/README.md`](apps/showcase/README.md) | Showcase dev server and screenshot capture |

---

## License

[MIT](LICENSE)
