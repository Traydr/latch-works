# ADR 0003: Oriel moves to Blood, and the Rust app is frozen

- **Status**: Accepted
- **Date**: 2026-12-27
- **Decision owners**: Latch Works maintainers

## Decision

`apps/oriel-blood`, Oriel in [Blood](https://blood-lang.org), is where Oriel is developed from now on.
`apps/oriel`, the Rust app on GPUI, is frozen: it gets no features, and a fix only when it could lose or
damage the owner's files. It stays in the repository until the list below is done.

On the owner's Mac the Blood app replaced it in Applications on 2026-12-27. On 2026-12-30 its
history, decisions and settings moved over, and the Blood app took its data folder,
`~/.latch-works/oriel`. The Rust app must not be started again: it would take that folder for its own.

## Why

- A clean build takes 10 to 20 seconds, against about 4.5 minutes in Rust, and an agent waits for many.
- The port does View, Tidy and Sync with the Rust app's results. On the 21,136-file fixture the two
  catalogs were equal, in about the same time.
- On copies of a real 369-file archive (2026-12-27), both apps recorded the same scan. With conversions,
  duplicates, junk and odd names added, Tidy up and Duplicates left the same files byte for byte, and
  undoing all of it gave back the start, dates and tags included. Twelve kills during a run lost nothing.

## What it costs

- Blood is early pre-alpha. Each release may break the code, and may change behaviour without a compile
  error, so an update follows "Update Blood" in `apps/oriel-blood/README.md`.
- Compiler bugs are likelier than in Rust. Tidy's kill, undo and round-trip tests are what guards the
  archive, and must not be weakened.
- Its TLS and cryptography are unaudited.

## Before the Rust app goes

- [x] On a Mac, Tidy empties holding into the Trash of the disk it is on, or keeps it and says why (run
      on 2026-12-27 on the system disk, another disk, and one without a usable Trash).
- [x] On Windows, Tidy empties holding into the Recycle Bin, or keeps it and says why (run on 2026-12-27
      on the system disk, with a batch too large, one with a long path, one with an open file, and the
      app killed before and after the shell's call).
- [x] Tidy works on the owner's own folders, by the Rust app's rule: a run with `ORIEL_DATA_DIR` set is
      sandboxed, and the owner's own is not.
- [x] Roots, history, holding, settings and Sync profiles move over (the owner's Mac, 2026-12-30: 2,192
      changes, 694 dismissals, marks and View's settings, by a script run once. Holding was empty, and Sync
      had the same profile).
- [ ] Sync has run against a real Pane View over HTTPS, and the owner accepts Blood's TLS or Sync uses
      the system's.
- [x] An installer for macOS, a disk image (2026-12-28).
- [x] An installer for Windows, through Velopack as before (2026-12-28).
- [ ] Right-click menus and folders dropped on the window, which wait for Blood's `ui`.
- [ ] The libraries and ffmpeg come from the port's own scripts. On a Mac the Rust workspace's `xtask`
      still fetches them.
