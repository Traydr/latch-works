# Oriel in Blood

Oriel, ported from `apps/oriel` (Rust, GPUI) to [Blood](https://blood-lang.org) 0.0.25 and its native
`ui` package. New work goes here; the Rust app is frozen and is the reference for how things behave
([why, and what is left](../../docs/adr/0003-oriel-moves-to-blood.md)). It is made for macOS arm64;
Windows x64 works from a terminal, with the gaps `README.md` lists.

## Safety

- The data root is `~/.latch-works/oriel-blood`, or `ORIEL_DATA_DIR`. Never open, read or write
  `~/.latch-works/oriel`, which is the owner's real app data.
- Always set `ORIEL_DATA_DIR` to a scratch folder, for the app and for every check. Such a run is
  sandboxed: Tidy only takes roots under that folder's `sandbox/` or the temp folder. Without it the app
  opens the owner's own data and Tidy takes any folder, so never start it that way.
- Tests and checks change files only in temp folders. `~/.latch-works/oriel-fixtures` is read-only:
  copy from it with `cp -c`. No test talks to a real Pane View; use a loopback fake.
- Blood's TLS and crypto are unaudited.
- One process per data root: `main` takes `instance.lock` and the engine locks its catalog, since a
  second one's crash recovery would undo the first one's running change. Keep both locks.
- Temporary files are noted in the catalog before they are made, and only noted ones are deleted.
- Only `plans_delete.blood` deletes the owner's files for good, and only ones the catalog has as held,
  inside Tidy's own holding, after the owner confirmed and never more than they were asked about
  (`Agreed`). Nothing else may. (A move to another disk removes
  the source once its copy is checked.)

## Packages (`pkg/<dir>`, package and namespace `oriel.<dir>`)

| Dir | Ports | Holds |
| --- | --- | --- |
| `domain` | `core-domain` | names, sort and collation, comics, gallery entries, number and date text |
| `format` | `core-format` | archive format policies |
| `paths` | `core-paths` | data root, native libraries' search |
| `runtime` | `runtime` | cancel and pause tokens, file facts |
| `tools` | `tools` | ffmpeg and ffprobe runs |
| `media` | `media`, `vips`, `avif` | stills, thumbnails, AVIF encoding, video through libmpv |
| `sync` | `core-sync` | the sync engine |
| `tidy` | `core-tidy` | the Tidy engine |
| `kit` | `ui` | theme, controls, layout, toasts, jobs panel, preferences |
| `msg` | (none) | the one `Msg` enum the window uses |
| `view`, `tidyui`, `syncui` | `mode-view`, `mode-tidy`, `mode-sync` | the three modes |
| `app` | `app`, `launch` | main, the event loop, workers, shell, welcome, settings, scripts |
| `bundle` | `xtask` | the program that makes `build/Oriel.app` |

Engines never depend on `ui`. Function names follow the Rust, so each can be found in both.

## How the app fits together

One thread owns the window, all UI state and the textures. Workers own blocking work.

- `ui.View<Msg>` has one message type per window, so every mode's messages live in `oriel.msg`:
  `pub enum Msg { Shell(ShellMsg) View(ViewMsg) Tidy(TidyMsg) Sync(SyncMsg) }`, one file per mode.
  Messages are small and cloneable. Pixels never travel in a message.
- A mode package exports:
  - `State`, and `State.new(...)`;
  - `Job`, work for a worker thread, and `Event`, what a worker answers. Both are moved through
    `std.sync.Channel`;
  - `draw_sidebar`, `draw_page`, `draw_overlay`, `draw_settings`: `(s: State, cx: oriel.kit.Look, mut v: ui.View<oriel.msg.Msg>)`;
  - `on(mut s: State, move m: oriel.msg.<Mode>Msg, mut out: Out)`: pure, does no I/O. `Out` holds
    `jobs: Vec<Job>` and `shell: Vec<oriel.kit.Request>` (toasts, preferences, hand-offs, commands);
  - `on_event(mut s: State, move e: Event, mut out: Out, mut tex: oriel.kit.Textures, mut sh: ui.Window) needs { ui.WindowHost }`,
    which uploads pixels (View's needs `ui.MacUnsafeHost` too: on a Mac a video larger than the window reaches
    it in an IOSurface, see `media/surfaces.blood`);
  - `run(job, ...)`, called on a worker, sending any number of `Event`s and checking its cancel token.
- `app` sends jobs to workers, and each worker calls `Window.post_event` after queueing an event, so
  the loop sleeps until there is input or an answer. It never polls on a short timer.
- Tidy prints small stills in processes of this same program, one for each lane, started with
  `--read-pictures`: threads of one process wait on libvips' own lock (`tidy/similarity_readers.blood`).
  `main` answers that before it takes the data folder's lock, and such a process opens nothing of the data.
- `ORIEL_SCRIPT` plays input as in `docs/runbooks/oriel.md`, plus `shot <file.png>`, and
  `ORIEL_HEADLESS=1` opens an offscreen surface. Every screen must be reachable this way.

## Platforms

- Branch with `if std.os.target() is .Windows { … } else { … }`. The other system's branch is dropped
  before linking, so its C functions need not exist. Leave the macOS branch as it was.
- A test of what only one system has takes `@target(os: "macos")`, and shows as skipped elsewhere.
- Paths inside the app use `/` on both systems, with a drive on Windows (`C:/Users/…`). Use
  `oriel.domain`'s `full_path`, `is_full_path`, `top_of` and `parent_folder`, and `oriel.paths`'
  `home_folder`, `temp_folder` and `real_path`. `shown_path` is only for text the owner reads.
- A packaged app finds its libraries only in itself (`paths/layout.blood`): on a Mac in the bundle, on Windows
  beside the executable, where a `licenses` folder marks it. `tools/package-windows.ps1` makes the latter.
- Velopack's installer runs the Windows app with `--veloapp-…` and waits for it to end. `main` answers before it
  opens anything: keep that first.
- Windows calls live in `pkg/runtime/win/runtime_win.c`. Renames there never replace a file, and a
  volume that gives no file identity is refused: Tidy's safety rests on both.

## Working here

```sh
export PATH="$HOME/.blood/bin:$PATH"
blood --db .blood/<your-name> test pkg/<dir>     # inner loop
blood --db .blood/<your-name> check && blood --db .blood/<your-name> lint
blood --db .blood/app build oriel.app.main -o build/oriel
```

- `blood lint` exits 1 on warnings, and there are about 110: look for new ones in what you changed.
- `blood guide list`, `blood guide std`, `blood show --docs SYM` and `blood map --sig 'std.sys.*'`
  answer language questions.
- The rules shared with TypeScript are pinned by `apps/oriel/conformance`; tests read those vectors
  in place. Commit tests that pin behavior worth keeping, as the root `AGENTS.md` says.
- Stop and report if the file `DISK_STOP` appears in the notes folder you were given.
- To move to a newer Blood, follow "Update Blood" in `README.md`.
- Blood problems worth knowing go in `NOTES.md`, with the workaround.
