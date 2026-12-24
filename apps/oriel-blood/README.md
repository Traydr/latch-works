# Oriel in Blood

An experiment: [Oriel](../oriel) rewritten in [Blood](https://blood-lang.org) 0.0.22 with Blood's own
`ui` package. The Rust app is still the real one. This one runs on Apple silicon Macs only.

[AGENTS.md](AGENTS.md) has the design, and [NOTES.md](NOTES.md) what working in Blood was like.

## Set up

```sh
curl -fsSLO https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh && sh install.sh
export PATH="$HOME/.blood/bin:$PATH"
```

`blood` fetches the version `workspace.blood` pins if you have another, and the packages the app uses
at the first build. The app also loads the libraries and ffmpeg that the Rust workspace makes. If
`apps/oriel` does not have them yet, get them once as
[its runbook](../../docs/runbooks/oriel.md) says:

```sh
cd apps/oriel
cargo run -p xtask -- libmpv
cargo run -p xtask -- vendor libvips
cargo run -p xtask -- vendor libavif
cargo run -p xtask -- fetch-media-tools
```

## Build, run and test

From `apps/oriel-blood`:

```sh
blood build oriel.app.main -o build/oriel
build/oriel

blood test pkg/view     # one package
blood test              # all of them
blood check && blood lint
```

`ORIEL_OPEN=<file or folder>` opens View on it. `ORIEL_SCRIPT` plays input and takes pictures, and
`ORIEL_HEADLESS=1` does that with no window; [script.blood](pkg/app/script.blood) lists the steps:

```sh
ORIEL_DATA_DIR=/tmp/scratch ORIEL_HEADLESS=1 ORIEL_SCRIPT='idle; shot /tmp/view.png' build/oriel
```

Blood keeps what it has built in `.blood`, up to about 1 GB. It can be deleted.

## Bundle

```sh
blood build oriel.app.main -o build/oriel
blood run oriel.bundle.main
open "build/Oriel Blood.app"
```

The bundle is about 185 MB, 127 MB of it ffmpeg and ffprobe, and needs nothing from this repository.
It has its own name and id (`dev.traydr.latchworks.oriel-blood`), so it sits beside the Rust app. It
is signed ad hoc and lacks ffmpeg's licence text, so it is for the Mac that made it, not for sharing.
Making it takes Xcode's command-line tools.

## Where data goes

`~/.latch-works/oriel-blood`, or the folder `ORIEL_DATA_DIR` names. The Rust app's data, in
`~/.latch-works/oriel`, is never opened. Sync's API token is encrypted in `sync/`, with its key in a
file beside it that only you can read. That keeps it out of plain sight, not from programs you run.

## Safety

- Tidy changes files, so it only takes folders in the data folder's `sandbox/` or the temp folder.
  Copy an archive there to try it. `ORIEL_BLOOD_ANY_ROOT=1` lifts that; do not set it for an archive
  you have no copy of.
- View only reads the folders it shows.
- Sync talks to the server you name, and pushing and pruning change what is there. Blood's TLS and
  cryptography have not been audited: use a test server.

## Missing next to the Rust app

Shell:

- The menu bar has only what `ui` puts there: no File or Help menu, and no commands of the modes.
  About is in Settings › General instead.
- No progress on the Dock icon.
- Nothing stops a second copy from opening on the same data.
- No offer to move to Applications, no DMG, no Windows build.
- About names the licences but does not show their texts. The bundle has those of the libraries.

View:

- Folders cannot be dropped on the window.

Tidy:

-
