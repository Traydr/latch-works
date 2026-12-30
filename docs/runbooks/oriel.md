# Oriel Runbook

> The Rust app is frozen. Oriel is developed in `apps/oriel-blood`: see
> [ADR 0003](../adr/0003-oriel-moves-to-blood.md).
>
> Never start the Rust app without `ORIEL_DATA_DIR` set to a scratch folder: `~/.latch-works/oriel` is the
> new app's now, and this one would open and change it.

Oriel views, tidies and syncs a local archive in one native window: Rust on GPUI with GPUI Kit,
version 1.0.0. It began as Electron Oriel's port ([plan 063](../plans/063-oriel-rs.md), where it
was called Oriel RS) and has replaced the Electron app, which is gone from the repository. Its
code is the Cargo workspace in `apps/oriel`. It keeps its data in `~/.latch-works/oriel/`
(`%USERPROFILE%\.latch-works\oriel` on Windows).

## Try it

With the prerequisites below in place, from the repository root:

```sh
pnpm install                                   # once
pnpm --filter @latch-works/oriel bundle     # about 3 minutes the first time, seconds after
open "apps/oriel/target/release/bundle/Oriel.app"
```

The bundle step builds the LGPL libmpv the first time, fetches the pinned libvips, libavif,
ffmpeg and ffprobe, makes a release build, and leaves `Oriel.app` there; double-clicking it in
Finder works too. The pnpm scripts only run `cargo run -p xtask -- <command>` in `apps/oriel`,
so the same commands work without pnpm. What you will see:

- **View** opens empty, with an Open button at the top right. Pick a folder and it shows the
  folder's photos and videos as a gallery. Double-click one to open the viewer, where the arrows
  step and Escape closes; videos play there through the bundled libmpv.
  `open --env ORIEL_OPEN=<folder> "apps/oriel/target/release/bundle/Oriel.app"` opens
  a folder at start instead. View never writes into the folder it shows: its thumbnails go to
  `~/.latch-works/oriel/view/`.
- **Tidy** analyses the folders you add and offers to tidy them: duplicates, conversions, junk and
  shrinking. Its changes move files out to Holding, where they stay until you empty it, and each
  has an Undo.
- **Sync** pushes a folder to a Pane View server and prunes what was deleted.
- On the first start, the welcome asks for an archive folder for View, and Tidy and Sync if
  wanted. It can be skipped.

To install it like any app, make the DMG ([Making the app](#making-the-app)).

## Prerequisites

| | macOS (Apple silicon) |
| --- | --- |
| Rust | rustup; `apps/oriel/rust-toolchain.toml` pins the toolchain, and rustup installs it on the first `cargo` command |
| Platform tools | Xcode, or its command-line tools (`xcode-select --install`) |
| Node and pnpm | Node 26 and pnpm 12 (`pnpm install` at the root), for the conformance vectors |
| ffmpeg | The app's own pinned ffmpeg and ffprobe, fetched once (below); Homebrew's `ffmpeg` only for the fixture script, which needs its encoders |
| meson, ninja, pkgconf | `brew install meson ninja pkgconf`, to build the LGPL libmpv (below); nothing else from Homebrew is installed or linked (libavif's bottles are fetched by URL and relocated, below) |

Windows is best effort: it builds and packages from this workspace, and ran on the owner's machine
in plan 064; see [the Windows runbook](oriel-windows.md). Linux is not supported.

## Run it

Fetch the pinned ffmpeg and ffprobe once, the builds Electron Oriel pinned, by URL and SHA-256
(`crates/xtask/src/pins.rs`). They land in `apps/oriel/.media-tools`, which Git ignores;
`ORIEL_MEDIA_TOOLS=<folder>` points a development build at others. The tool tests skip, saying
so, until they are there.

```sh
cd apps/oriel && cargo run -p xtask -- fetch-media-tools
```

From the repository root:

```sh
ORIEL_DATA_DIR=<scratch folder> pnpm --filter @latch-works/oriel dev   # cargo run: a debug build of the app
pnpm oriel:check                       # cargo fmt --check, clippy -D warnings, cargo test
```

A crate with several integration test files has them as modules of one test binary, `tests/main.rs`:
every binary links on its own, and cargo runs one binary at a time, so one per crate links less and
runs a crate's files side by side. A file whose test changes the whole process keeps a binary of its
own: `crates/core-tidy/tests/quit.rs` and `crates/tools/tests/shutdown.rs`. `oriel-tools`,
`oriel-mode-view`, `oriel-avif` and `oriel-ui` have no `main`: each file there is its own binary,
named after it, as in `--test run`. In `apps/oriel`,
`cargo test -p oriel-mode-tidy --test main cases::` runs one file's tests, and a test's name after
`cases::` runs that test.
`ORIEL_TEST_WAIT_SECS=<seconds>` makes Tidy's UI tests give up a wait after that long instead of
three minutes, for a run that only needs to see a test fail.

Dependencies, and `oriel-core-tidy` and `oriel-vips`, whose pixel work runs on every still a test
scans, build at `opt-level = 1` even in debug builds (`[profile.dev.package]` in `apps/oriel/Cargo.toml`): a
clean build takes longer, and the tests run several times faster.

Debug builds carry line numbers for Oriel's own crates and no debug info for dependencies, which
makes them smaller and quicker: a panic's backtrace still names files and lines, but a debugger
cannot show variables. For a debugger session, `CARGO_PROFILE_DEV_DEBUG=full cargo build -p oriel`
in `apps/oriel` builds Oriel's crates with everything. [oriel-builds.md](oriel-builds.md) has the
measurements, and the optional build cache for working in several worktrees.

`ORIEL_DATA_DIR=<absolute folder>` moves the data root, as `--user-data-dir` did for
Electron Oriel. View opens a folder through its Open button, or at start with
`ORIEL_OPEN=<folder>`.

Measure release builds: `cargo build --release -p oriel` in `apps/oriel`.

## Settings files and check variables

The shell keeps Electron Oriel's window state in `shell/window-state.json`, in the same format and
in coordinates across every display as Electron kept them, so the window reopens on the display
it was on. The values Electron kept in localStorage (`oriel.theme`, `oriel.sidebar`, `oriel.mode`,
Tidy's `oriel.tidy.view`, …) are in `shell/local-storage.json`. Each key is named beside the code
that reads it; the two `xtask measure` seeds are `oriel_launch::storage_keys`.

The app reads its `ORIEL_*` variables once, at launch, into `oriel_launch::Launch`
(`crates/launch`), and builds the shell and every mode from it: each parses the check variables it
owns (the shell's in `crates/app/src/check.rs`, each mode's in its `check.rs`). The variables
`xtask measure` sets are `oriel_launch::variables`, which both read. A state the owner reaches with
the pointer or the keys is reached with `ORIEL_SCRIPT`, which warns in the log about a step or a
key it cannot read; the other variables seed what input cannot reach:

| Variable | Effect |
| --- | --- |
| `ORIEL_DATA_DIR=<folder>` | The data root, as `--user-data-dir` was for Electron Oriel |
| `ORIEL_OPEN=<folder or file>` | View opens it at start, and the window opens on View |
| `ORIEL_SCRIPT=<steps>` | Plays input through the window's own event path once it has drawn, so any state the owner reaches can be reached and captured: hover, focus, tooltips, live scrolling, menus, dialogs. Steps split by `;`: `wait <ms>`; `idle`, which waits until no mode reports work (a folder listed, a scan and its analysis done); `move <x>,<y>`, `click <x>,<y>`, `double <x>,<y>`, `scroll <x>,<y>,<dy>`; `key <keystroke>` (`key cmd-,`, `key ?`, `key alt-cmd-5`); `action <name>`, an action by its GPUI name, sent where a key would go (`action view::OpenFolder`, `action gallery::ActivateSelected`, `action oriel::About`, `action tidy::AddFolder`); `toast <words>` and `fault <words>`, a toast with Undo that stays, or a fault, to see where it sits, with `\| <words>` for a second line. Clicks, keys and actions do what the owner's would: use a scratch data folder |
| `ORIEL_ACTIVITY=tidy=0.4,sync=working` | Fakes mode activity; a faked progress holds quitting, so press ⌘Q twice |
| `ORIEL_ACTIVITY_PANEL=1` | Opens the activity panel at the bottom right whenever work runs |
| `ORIEL_ACTIVITY_JOBS=<n>` | Puts that many pretend jobs on the activity panel, in turn running, paused, in the background and queued, to see it and what stands on it without real work |
| `ORIEL_WELCOME=1` | Shows the first-run welcome under `ORIEL_DATA_DIR` (it shows once otherwise, until `shell/welcomed` exists) |
| `ORIEL_SYNC_PLAN=1` | Sync plans the active profile at start |
| `ORIEL_SYNC_CHECK=form\|plan\|run\|done\|clean\|log` | Sync shows the new-profile form, or a made-up profile's made-up plan; `run` adds a push under way, `done` one finished with a failure, `clean` one finished without, which leaves Prune enabled, `log` the run log too. Only with `ORIEL_DATA_DIR` set; another value, or a run without it, logs a warning and shows nothing. Nothing goes over the network, and only the check profile is written, in that data folder |
| `ORIEL_TOOLS_KEEP_RUNNING=1` | Tools run on when their job is paused, as they do where they cannot be suspended: Pause says "Pausing after …" until the file is done |
| `ORIEL_TIDY_ROOT=<folder>` | Tidy opens on that root, adding and scanning it if it is not one yet (in a sandboxed run, one inside the sandbox). Input would have to walk Tidy's folder picker to it, so `xtask measure` and the shell's spike seed it |
| `ORIEL_TIDY_PAGE=<page>` | Tidy opens on that page (`overview`, `library`, `duplicates`, `duplicates:identical`, `duplicates:variants`, …). A script reaches the same with the page's key (`key alt-cmd-2`); the variable stays because `xtask measure` and the shell's spike set it |
| `ORIEL_MOVE_OFFER=1\|move` | Offers the move to Applications even in a run that would skip it; `move` takes the offer without asking, as Move to Applications (and Replace) would |
| `ORIEL_APPLICATIONS_DIR=<folder>` | Where that move goes, read only when the offer is forced |

The native-library overrides (`ORIEL_LIBVIPS`, `ORIEL_LIBAVIF`, `ORIEL_LIBMPV`,
`ORIEL_MEDIA_TOOLS`, under "Video through libmpv") are not launch settings: tests, examples and
xtask use them with no launch, so they are read where the library is searched for. So are the
sync stack's `ORIEL_SYNC_STACK_*` (Sync's stack tests and `sync_bench`) and `mpv_spike`'s
`ORIEL_SPIKE_PANEL=volume|speed`, which opens the player's volume or speed panel for screenshots.

What used to have a variable of its own is a script now, for example:

| Check | `ORIEL_SCRIPT` |
| --- | --- |
| About | `action oriel::About` |
| Settings at the mode's section | `key cmd-,` (then `click` the section in Settings' sidebar for another) |
| The shortcut sheet | `key ?` |
| Tidy's folder picker | `idle; key cmd-o` |
| A Tidy page | `idle; key alt-cmd-<n>`, ⌥⌘1–5 in the sidebar's order |
| Tidy's change running, with Undo queued behind it | `idle; key alt-cmd-1; key cmd-enter; wait 1000; key cmd-z` (Tidy up, then its Undo: it changes files, so point it only at a copy) |
| Duplicates' Matching popover, a video playing in the loupe | `idle; key alt-cmd-2; click <x>,<y>` on the button or the picture |
| Duplicates on a later set, with another version kept, in the loupe | `idle; key alt-cmd-2; key s` (each `s` skips a set); `key shift-<n>` keeps version n as well; `key space` opens the loupe; `scroll` or `key pagedown` moves down its versions |
| The Library's first files selected, with the selection bar | `idle; key alt-cmd-3; key down; key shift-down; key shift-down` |
| The Library's inspector, or the other view | `key i`, or `click` the view switch |
| Quick Look, the folder picker a Move to… opens | In the Library, `key down; key space`, or `key down; key cmd-shift-m` |
| Holding's files selected, History's newest entry open | `idle; key alt-cmd-5; key cmd-a`, or `idle; key alt-cmd-4; key down; key right` |
| The sheet that asks whether to forget a folder | `click` the location switcher, then its `Forget “…”…` |
| View's viewer on its third tile | `idle; key right; key right; key enter` |
| View's grid scrolled | `idle; scroll 700,400,-1200` |
| View's folder overlay, comic mode, a player panel, the location switcher's menu | `idle; click <x>,<y>` on the button |
| A toast with a second line | `toast Moved 3 files \| Undo in History`, or `fault …` |

View's Debug logging setting prints each thumbnail event to the terminal as a `[thumbnails] …`
line on stderr; Performance monitoring adds a Timings group to View's Diagnostics.

## The sandbox

Tidy takes any folder Electron Oriel's Tidy takes, and changes files in it, when the app runs on
the owner's own data in `~/.latch-works/oriel` (plan 063, decision 18). It keeps Electron's
refusals: a folder that is missing, a file, or one that holds or lies in another root. A root on
another volume holds its files on that volume, in `.latch-works/oriel/holding/` at its top, so
holding there is a rename.

A run with `ORIEL_DATA_DIR` set (every check, test and agent run) is sandboxed: Tidy takes
only a root under that data folder's `sandbox/` or the temp folder, refuses a Move to… outside
them, and holds every file in its own data folder. The folder picker, the welcome, Settings and
a refused hand-off say so; the owner's run shows none of it. Agents change only archives under
`/tmp` or a scratch data folder's `sandbox/`, and copy (`cp -c`) what they need there. What would go to the system
Trash (Empty to Trash, Forget, the old copy after a move to Applications) goes to
`<data>/sandbox-trash/` instead, so a run never touches the owner's Trash.

The synthetic fixtures live outside every data folder, in `~/.latch-works/oriel-fixtures/`:

```sh
node apps/oriel/scripts/fixture/make-fixture.ts --profile smoke   # spike-fixture-smoke: about 250 files, 200 MB
node apps/oriel/scripts/fixture/make-fixture.ts                   # spike-fixture: 21,135 files, 19 GB
```

The script is seeded and resumable, and refuses any output outside `~/.latch-works/oriel-fixtures`
or `/tmp`. View, Sync and the examples read a fixture where it is; for Tidy in a sandboxed run,
clone it into the run's `sandbox/`, or make that `sandbox` a link to the fixtures' folder, as
`xtask measure` does.

## What Tidy changes on disk

Tidy keeps Electron Oriel's Tidy rules (once the Glazier app's, plan 058). Scanning never writes
inside a root; the catalog (`tidy/catalog.sqlite` in the data folder) is rebuildable by
rescanning and never authoritative. Every change applies at once and ends with a toast that has
**Undo**, duplicate decisions included; ⌘Z undoes the last change and History lists them all.
Nothing asks first except forgetting a folder. Before each step Tidy re-reads the file and skips
it if its size, mtime or ctime moved since the scan ("changed since the scan": rescan and apply
again). A ctime that moved alone is what a sync client leaves when it tags a new file (Tresorit
writes `tresorit.fileId` a few seconds after the file appears): the file is taken if it still
hashes to the catalog's SHA-256 or, for a conversion of a file with no hash, if it is still the
same inode. Undo reverses a change's finished steps, newest first.

| Action | What happens on disk | Undo |
| --- | --- | --- |
| Move to holding (and resolving duplicates) | The file moves into its root's holding folder, `tidy/holding/<root id>-<root name>/<batch>/<its path>`. A root on another volume holds in `.latch-works/oriel/holding/` at that volume's top, so a removal stays a rename; a root that is a whole volume holds in the data folder by copying. | Moved back, unless something now sits at the original path. |
| Clean up | System junk goes to holding, empty folders are removed, and extensions that do not match the bytes are renamed (an AVIF saved as `.jpg` becomes `.avif`). | Each step is reversed. |
| Move to… / Rename / Fix extension | Renamed in place, or moved to the chosen folder (copied then deleted across volumes, keeping mtime). | Moved back. |
| Convert, Shrink, remove a silent track | The result is written to `<target>.glazier-tmp`, checked (it decodes; dimensions, duration and tracks as planned; re-encodes at least 5% smaller), given the original's mtime and renamed into place; the original goes to holding. Video goes through the pinned ffmpeg. Identical copies share one encode (below). | The result goes to holding and the original comes back, for each copy on its own. |
| Restore (Holding, ⌘⌫) | The held file moves back to its original path. | — |
| Empty to Trash (Holding, ⇧⌘⌫) | Each holding batch goes to the system Trash (the Recycle Bin on Windows), without asking: the Trash is the safety net. | Only from the Trash. |

A file whose conversion came out no smaller is kept as it is, and Convert stops offering it
until its bytes change. A converted file keeps the original's modification date, so date sorting in View and Pane View
holds, but not its creation date or extended attributes (Finder tags). A change cut short by a
crash or a forced quit is marked stopped on the next launch, and the `*.glazier-tmp` files
beside its pending targets are deleted; its finished steps stay finished and can be undone.

**Duplicates and Convert or Shrink, in either order.** Files in open duplicate sets convert and
shrink like any other, and the sets can be resolved afterwards:

- Files with the same SHA-256 changed the same way share one encode, whichever plan changes them,
  so stopping a run or leaving a copy out loses nothing. Before a step takes an earlier result it
  hashes its own source and the result; if either fails it encodes as usual. The result is cloned
  (`fs::copy`, a clone on APFS, ReFS and btrfs, a plain copy on other volumes or across them). Hard
  links of one file stay hard links of one file, so no new set appears. Each copy's original goes
  to holding and each copy has its own Undo, which depends on no other step. The set stays
  identical, with the same file ids, without waiting for a scan.
- A copy left out of a change (by selection, or a name already taken) becomes a similar version of
  the others until it is changed too.
- A similar version encodes on its own, gets a new SHA-256 and print, and stays in its set by that
  print once background analysis reaches it. With background analysis off, it is out of the set
  until a check is run. An AV1 shrink's motion print stays within Balanced (median 0 to 4 of 64
  bits on eleven kinds of synthetic picture, 8 on pure noise; Balanced allows 9, Strict 5).
- Files keep their ids through a change and its Undo, so dismissals and choices made in a set
  stay. Set keys are `set:<lowest id>`.
- **Folder priority** (plan 065). After a preferred folder and sound, the keeper rules prefer the
  copy in the folder the owner usually keeps from, learned from duplicate resolutions still in
  effect (`plan_steps` of `resolve-duplicates` plans, done and not undone): a hold reason names the
  copy of the same picture kept, so each held file says one folder won over another. Folders are
  told apart by up to three path parts below the root, falling back a level for a pair never
  decided. An Undo takes its lesson back; nothing is stored apart from the history. Each hold step
  also records the copies the set suggested (`suggested` in its spec), so overrides can be counted.
  Duplicates numbers a set's folders in tile order, badges each tile with its folder, and lists the
  folders on the right; a click there or ⌥1–9 keeps that folder's copy of each picture, and the
  suggested copy of a picture it lacks. Settings › Folder priority lists the folders compared at
  each level, best first; moving one stores that group's order in the settings (`folderOrders`),
  which goes before every learned record, a deeper one too, and "Use learned order" drops it.
  `--example folder_priority` measures it on a copy of a catalog.
- When pixels, sound, length, home folder, format and extension tie, the keeper rules prefer the
  copy Tidy re-encoded to save space over the very bytes it was made from, while those wait in
  holding (`files.reencoded`, cleared when the bytes change, matched to the step's
  `source_sha256`): the owner asked for that encode. A larger file that is not its source still
  wins. The reason says so and names the size difference, and the owner can keep the larger copy.
  Whichever goes waits in holding.
- AV1's totals count one encode for a set of copies and a hard-linked file's bytes once, and a
  Tidy up with AV1 takes a set of copies whole. The Tidy page's saving counts every file it would
  change, copies included, and says under the figure how much of it is on copies that Duplicates'
  totals would remove, so the two can be read together.

After every scan and change, background analysis fingerprints every still (a 64-bit perceptual
hash) and every video and animation (frames at 10, 30, 50, 70 and 90% of its length), and
measures each soundtrack's loudness: one whose loudest moment stays below −60 dBFS is silent.
It waits behind anything the owner asks for; Settings › Background analysis turns it off, after
which the Tidy page offers **Check now**. Similar matches need the same aspect ratio (within 3%).

Tidy never talks to Pane View. To bring the web library in line afterwards, `lockstep plan`
(converted files show as new paths, their originals as missing), `lockstep push`, then
`lockstep prune`, or Sync's Plan, Push and Prune. Holding is outside every root and never
syncs; `.latch-works` is a system folder to `media-domain`, so no scan reads it.

## Keeping the two implementations in step

Each rule Oriel ports from a TypeScript package that Pane View, the Lockstep CLI or Gather Box
still use is pinned by vectors in `apps/oriel/conformance/<folder>/` (`media-domain`,
`media-format`, `lockstep-core`; that folder's README says which suite makes each). The
package's Vitest suite checks that TypeScript still produces them, CI runs those suites
on every pull request, and `cargo test` checks that Rust does. When a TypeScript rule changes on
purpose, rewrite the vectors and port the change:

```sh
ORIEL_UPDATE_VECTORS=1 pnpm -r --filter "./packages/**" test
```

Then `pnpm oriel:check` shows what Rust must change. Known differences are listed in the
tests themselves (the 19 Han pairs in `crates/core-domain/tests/conformance.rs`).

Rules only Oriel runs are frozen fixtures: no TypeScript makes them, so change one only with the
Rust change that needs it. `apps/oriel/conformance/README.md` lists them (the comic and gallery
entry rules, the video policy, the stored Sync profile and token, and a few keys
inside files the TypeScript still makes).

Tidy has no TypeScript twin left: Oriel's engine is the only implementation. Its rules are pinned by unit tests beside the code (the keeper, similar
groups, duplicate sets and Spot variants, sniffing, fingerprints), and what it does to files by
`crates/core-tidy/tests/round_trip.rs`, which builds an archive at test time
(`crates/test-archive`: stills drawn in code, clips from the pinned ffmpeg), makes each change
Tidy offers, and checks that its Undo puts every file back as it was, bytes and dates included.
The repository holds no media for them; without the pinned ffmpeg the video cases skip, saying
so.

Spot variants is on by default, and plan 061 records how its rule was measured. Prints from an
older version are made again when Tidy opens, and the pairs they call copies get a closer look at
512×512, of which only the answers are kept. Closer looks always read through libvips, because the
Mac's hardware route reads damaged files libvips refuses. A pair that cannot be read keeps both files and is asked again at the next launch or scan. A similar set whose stills lack a
print or an answer, or with a version still due its fingerprint, offers nothing and waits out of
every queue, counted under Duplicates' scopes as being checked, with Check now when no analysis is
running to finish it. With Spot variants off nothing judges whether stills differ, but a similar set
holding an AVIF or HEIF waits the same way until libvips has read its files, so a removal never rests
on the hardware route alone.

## Video through libmpv

Video plays through libmpv (plan 063, decisions 4 and 7), which plays MKV, WebM, AVI, FLV and
ASF as well as MP4, and seeks AV1 exactly. It is the only engine: the AVPlayer one is gone, and
where no libmpv loads a video shows the reason over its poster. On macOS frames draw through
OpenGL into an IOSurface; elsewhere in software. `mpv_spike` can measure the software path on
macOS (`ORIEL_MPV_RENDER=sw`, below); the app has no switch for it.

Decoding is in hardware, except where a player has a scrubber (View's viewer, Tidy's version
player) and the video is H.264 or AV1: its exact seeks are then made quick by decoding in
software, which gets from the keyframe before a seek's target two to three times sooner than the
hardware path does, for a different reason on each system.

- **macOS:** FFmpeg gives VideoToolbox one frame at a time, but hardware still plays for less CPU
  (11 % of a core, not 21 %, for 720p30 H.264, and 20 %, not 70 %, for 1080p60 AV1). So the file
  plays in hardware, and a second mpv core, paused and silent, decodes it in software and shows
  each exact seek's picture first (`crates/media/src/video/seek_picture.rs`). The player's own
  core lands a moment later and plays on from there. On an M5 Pro, over videos of the owner's
  library, the picture of an exact seek comes in a median of 18 ms in H.264, where the player's
  own core lands in 50 ms, and in 80 ms, not 152 ms, in AV1. H.264 has a second core at every
  size, and AV1 up to 1080p. A file the hardware does not take has none: mpv decodes it in
  software in the player's own core, which seeks as soon. The second core opens at a seek and
  closes 15 s after the last one. While open it holds the file's decoders a second time: 100
  to 250 MB up to 1080p, and 800 to 950 MB at 4K. Closing gives back about half of that at
  once. The rest goes back to the allocator, and stays in the footprint until macOS reclaims it
  or the next open reuses it.
- **Windows:** the software renderer has every hardware frame copied back to memory, and H.264
  decodes slower in hardware than in software even before that. Playing costs about the same
  CPU either way, so software decodes the file, with no second core, where it has no more pixels
  a second than 1080p at 60 fps (which takes in 1440p at 30 fps). On a Ryzen 5 5600H with an RTX
  3060, over made clips, the median exact seek fell from 203 ms to 87 ms in 1080p60 H.264 and
  from 266 ms to 194 ms in 1080p60 AV1.

HEVC seeks no sooner in software, so it stays in hardware alone, as do previews, which never
seek. Linux is not measured, and stays in hardware. The rule and its figures are in
`crates/media/src/video/client.rs` (`quick_seeks`). Where an exact seek's picture comes this
soon, a click on the scrubber lands on its frame at the press, without waiting to be let go.

Oriel builds its own LGPL libmpv (decision 8) from pinned sources, in one command:

```sh
pnpm --filter @latch-works/oriel libmpv     # cargo run -p xtask -- libmpv
```

It is built from source because no prebuilt LGPL libmpv dylib exists: MPVKit's LGPL builds are
static archives, and IINA's and mpv's own builds are GPL.

- **What it builds.** mpv 0.41.0 (`-Dgpl=false`, libmpv only), FFmpeg 9.0.2 (no
  `--enable-gpl`, `--enable-nonfree` or `--enable-version3`; every demuxer, decoder and
  VideoToolbox, no encoders, muxers or network), libplacebo, dav1d (AV1 in software where
  VideoToolbox cannot), and libass with FreeType, FriBidi and HarfBuzz, which mpv requires. The
  pins, hashes, licences and flags are in `crates/xtask/src/libmpv/sources.rs`.
- **Where it goes.** `apps/oriel/.libmpv/<id>/`, git-ignored, with `.libmpv/current` pointing
  at it: 13 dylibs, 26 MB, each named `@rpath/…` and finding the others through
  `@loader_path`, ad hoc signed, for macOS 13 and later. Beside them are `manifest.json`
  (versions, hashes, flags, toolchain, and what the libraries report: each FFmpeg library says
  "LGPL version 2.1 or later"), `SHA256SUMS` and `licenses/`. `--out <dir>` builds the set
  somewhere else, to compare two builds.
- **How long.** 82 s from nothing on an M5 Pro, about 50 MB of downloads included; 78 s with the
  downloads cached. It is resumable: rerun it after an interruption and it carries on from the
  step that did not finish. The work tree is `apps/oriel/target/libmpv/` (sources, builds,
  logs; deleted on success unless `--keep-work`). It refuses a download whose SHA-256 differs
  from its pin, builds with only meson, ninja, pkgconf and the system on `PATH`, and checks with
  `otool` that nothing outside the set and the system is linked.
- **Reproducible.** The command replaced a Node script (2026-10-29). Since recipe revision 2
  (set `mpv-0.41.0-ffmpeg-9.0.2-lgpl-83e766fd1f`) two builds are byte for byte the same in all 13
  dylibs: the builds run with `GIT_CEILING_DIRECTORIES` at the work root, so libass and
  libplacebo no longer embed the checkout's `git describe`, and with `ZERO_AR_DATE=1`.

The app finds libmpv, libvips, libavif, ffmpeg and ffprobe the same way
(`NativeSet` in `crates/core-paths/src/native.rs`), and logs each library it loaded at the `log`
crate's info level (the app installs no logger yet):

1. in the package it runs from (the bundle's `Contents/Frameworks` and
   `Contents/Resources/media-tools`, or the Windows install's folder), and nowhere else: a
   package without one says it was packaged without it;
2. outside a package, the file `ORIEL_LIBMPV`, `ORIEL_LIBVIPS` or `ORIEL_LIBAVIF` names, or the
   folder `ORIEL_MEDIA_TOOLS` names;
3. else the development copy: `apps/oriel/.libmpv/current`, `.vendor/libvips/current/lib`,
   `.vendor/libavif/current` (`.vendor/libavif-windows` on Windows), `.media-tools/<platform>`.

A development build on macOS without the LGPL libmpv falls back to IINA's
(`/Applications/IINA.app`), read in place (`NativeSet::LIBMPV`'s fallback). IINA's build is GPL:
it is for development only, and a packaged app never loads it.

## Vendored libraries

libvips and libavif are not built here: they come prebuilt, each pinned by URL and SHA-256, and
are checked before anything unpacks them (the owner's decision of 2026-10-29). One command fetches
both, or the one named:

```sh
pnpm --filter @latch-works/oriel vendor     # cargo run -p xtask -- vendor [libvips] [libavif]
```

Each lands in `apps/oriel/.vendor/<name>/<id>/`, git-ignored, with `.vendor/<name>/current`
pointing at it, beside its licences, `manifest.json` (URLs, hashes, how each hash was checked
against its publisher, licences, every library's links and minimum macOS) and `SHA256SUMS`. 7 s
from nothing, 21 MB of downloads (kept in `apps/oriel/target/vendor/downloads/`); a rerun
checks the hashes and does nothing. The pins are in `crates/xtask/src/pins.rs`, with Windows'
and the media tools'.

| Set | What | Size | macOS | Licence |
| --- | --- | --- | --- | --- |
| `libvips` | sharp's own build, `@img/sharp-libvips-darwin-arm64` 1.3.4 from npm (libvips 8.18.7, the one sharp 0.35.5 installs), its `lib/` as the package has it: one dylib that needs only the system | 18.2 MB | 11.0 | LGPL-3.0-or-later; the package's README lists each library inside |
| `libavif` | libavif 1.4.2 with aom 3.15.2, libvmaf 3.2.1 (aom links it) and dav1d 1.5.4 (libavif links it for decoding): Homebrew's `arm64_sequoia` bottles from its registry, renamed `@rpath/…` with `@loader_path` as their rpath and signed ad hoc again; aom's PATENTS comes from its source release | 6.3 MB, 4 dylibs | 15.0 | BSD-2-Clause, BSD-2-Clause-Patent |

- libavif publishes only command-line tools for macOS, and no other trusted prebuilt library
  has aom without bringing its own C++ runtime (conda-forge's), so the set is Homebrew's.
  Homebrew builds aom for macOS 15 and later only, so the set needs macOS 15.
- The vendored libvips is byte for byte the one in `node_modules`. `oriel-vips` loads one
  libvips per process, which View's stills (off macOS) and Tidy share; Tidy reads only through
  the 8.18 line, the build its fingerprints were tuned on. Tidy's tests find it the same way.
- `oriel-avif`'s tests skip, saying so, until the set is vendored.

## Making the app

`pnpm --filter @latch-works/oriel bundle` (`cargo run -p xtask -- bundle`) makes
`apps/oriel/target/release/bundle/Oriel.app` (under `$CARGO_TARGET_DIR/release/bundle/`
when that is set) with:

| Part | Where | Size |
| --- | --- | --- |
| The app's binary, `cargo build --profile dist -p oriel` (`[profile.dist]`: the release build with fat LTO over one codegen unit), stripped of its symbol table with `strip -x` | `Contents/MacOS/oriel` | 25 MB |
| The LGPL libmpv set, built first if it is not | `Contents/Frameworks/` | 26.1 MB, 13 dylibs |
| The vendored libvips, fetched first if it is not | `Contents/Frameworks/` | 18.1 MB |
| The vendored libavif, fetched first if it is not, its local symbols stripped; libmpv's dav1d 1.5.4 serves it, under the same install name | `Contents/Frameworks/` | 5.1 MB, 3 dylibs |
| The pinned ffmpeg and ffprobe, fetched first if they are not (`xtask fetch-media-tools`) | `Contents/Resources/media-tools/` | 126 MB |
| Each set's licences and manifest | `Contents/Resources/licenses/<set>/` | |
| The repository's licence | `Contents/Resources/licenses/oriel/` | |
| FFmpeg's `COPYING.GPLv3` and `LICENSE.md` from its pinned source release, and `NOTICE.txt`: download URLs and hashes, ffmpeg's configure flags, the licence those flags make it (GPL-3.0-or-later) and where its source is | `Contents/Resources/licenses/media-tools/` | |
| The licence files of each of the 536 crates in the binary, listed in `README.txt` with each one's licence expression; the 62 that ship no licence file of their own point at shared MIT and Apache-2.0 texts | `Contents/Resources/licenses/rust-crates/` | |
| `index.json`, one entry per folder, which the About dialog lists | `Contents/Resources/licenses/` | |
| The icon, `assets/oriel-icon.icns` (Electron Oriel's artwork), `Info.plist` (`dev.traydr.latchworks.oriel`) | `Contents/` | |

205 MB in all, against Electron Oriel's 503 MB. `LSMinimumSystemVersion` is the newest macOS any
part needs, so the libavif set makes the app's macOS 15 and later (Oriel's own floor is 13).
The command checks that every library in `Contents/Frameworks` links only the system and the
others there, signs the whole ad hoc (`codesign --force --deep -s -`), checks it with
`codesign --verify --deep --strict`, and loads libmpv, libvips and libavif from the finished
bundle. Ad hoc signing runs on the Mac that built it. `ORIEL_MACOS_SIGN_IDENTITY` names a
Developer ID identity instead, signed with the hardened runtime and a timestamp as for Electron
Oriel (not yet tried with a real identity); notarizing is a follow-up (decision 15). The dist
build takes about 4.5 minutes from clean on an M5 Pro, and about 3 minutes after any change,
since fat LTO relinks the whole program; `cargo build --release`, which the spikes and examples
use, keeps Cargo's defaults and its seconds-long rebuilds. The bundled binary has no
symbol table, so read a crash report against the unstripped build of the same UUID: `atos -o
<target>/dist/oriel`. The app carries no data: it uses
`~/.latch-works/oriel/` as a development build does.

### The DMG

`cargo run -p xtask -- dmg` (or `package`, which on macOS does the same) makes the bundle as above,
then `Oriel-<version>-arm64.dmg` beside it, verified with `hdiutil verify`. It prints the
image's path: `target/release/bundle/` (under `$CARGO_TARGET_DIR` when that is set). `dmg --app
<Oriel.app>` packs a bundle already made from this checkout instead of making it again.

The image is laid out as Electron Oriel's, whose Forge config gives appdmg the layout:

| | Oriel | Electron Oriel |
| --- | --- | --- |
| Volume | "Oriel", with the app's icon (`.VolumeIcon.icns` and the root's custom-icon flag) | "Oriel", the same icon |
| Window | 660 × 400, no toolbar, icons 128 px | the same |
| Icons | the app at (180, 180), the link to `/Applications` at (480, 180) | the same |
| Background | `apps/oriel/crates/xtask/installer/dmg-background.svg`, Electron Oriel's art reading "Drag Oriel onto Applications to install it." | the same art |
| Format | HFS+, compressed to ULFO (LZFSE, macOS 10.11 and later) | the same |

xtask does what appdmg does, in Rust and without AppleScript or Finder: it creates a blank HFS+
image with `hdiutil`, mounts it in the target folder, copies the app in with `ditto`, links
`/Applications`, joins the 1x and 2x pictures into one HiDPI TIFF in the hidden `.background`
folder with `tiffutil -cathidpicheck`, and copies the icon. It sets the Finder flags in
`com.apple.FinderInfo` itself (custom icon on the root, invisible on `.background` and
`.VolumeIcon.icns`), since `SetFile` comes only with Xcode. Then it writes the `.DS_Store`
(`crates/xtask/src/dmg/`): a `Bud1` buddy-allocated store with one B-tree leaf holding each
icon's `Iloc`, and the folder's `bwsp` (window bounds, no toolbar or sidebar), `icvp` (icon view,
128 px, background type 2) and `vSrn`, the two as binary property lists. `icvp` carries an alias
record pointing at the TIFF, as `macos-alias` writes it (its test checks it against the alias in
Electron Oriel's 0.1.4 DMG, byte for byte): the volume's name and mount point
(`/Volumes/Oriel`), the folder's and file's catalog IDs, and the path from the volume's root.
Finder resolves it by the volume's name and that path wherever the image is mounted. Last it
unmounts the image and converts it to ULFO.

The PNGs are Electron Oriel's own, rendered from the SVG at 660 × 400 and 1320 × 800 by sharp;
render both again (sharp, or resvg with the system's fonts) after changing the SVG. Finder hides the bottom line of the art behind the path and status bars when those are
on in Finder's settings, as it does for Electron Oriel's image.

Try an image without installing it:

```sh
hdiutil attach -nobrowse -mountpoint /tmp/oriel-dmg <image>
ditto "/tmp/oriel-dmg/Oriel.app" "/tmp/oriel-try/Oriel.app"
ORIEL_DATA_DIR=/tmp/oriel-try/data "/tmp/oriel-try/Oriel.app/Contents/MacOS/oriel"
hdiutil detach /tmp/oriel-dmg
```

**Installing.** Open the image and drag Oriel onto Applications. Started from anywhere else (the
mounted image, Downloads), the app offers to move itself, as Electron Oriel does: "Move to
Applications", "Not Now" (asks again next launch) or "Don't Ask Again" (remembered in
`shell/move-to-applications-declined`). Moving copies the bundle into `/Applications`
(`~/Applications` when that is not writable; Electron Oriel asks for an administrator instead),
replacing an older copy only when you say so and never one that is running, moves the old copy to
the Trash unless it is on a read-only volume (the image, or App Translocation's mount), and starts
again from Applications. Development builds, binaries outside a bundle and runs with
`ORIEL_DATA_DIR` set are not offered the move. A check sets `ORIEL_MOVE_OFFER=1` to be
offered it anyway, and `ORIEL_APPLICATIONS_DIR=<folder>` (read only in such a run) to move into
a scratch folder instead of Applications; the relaunch passes every `ORIEL_*` variable on.

**An unsigned copy someone else downloads.** The bundle is signed ad hoc, which runs on the Mac
that built it. A copy that arrives through a browser or AirDrop carries the quarantine attribute,
and Gatekeeper refuses an app with no Developer ID: macOS says it "cannot be opened" or "is
damaged". Either Control-click (right-click) the app in Finder, choose Open, then Open again in the
dialog (on macOS 15 and later: try to open it once, then System Settings > Privacy & Security >
Open Anyway), or clear the attribute once from Terminal:

```sh
xattr -dr com.apple.quarantine "/Applications/Oriel.app"
```

The owner builds it themselves on their own Mac, which needs neither (decision 19).

### Windows

`cargo run -p xtask -- package windows` makes a Velopack Setup.exe on Windows;
`package windows --stage-only [--exe <oriel.exe>]` lays out the folder it installs on any
system. [The Windows runbook](oriel-windows.md) has the rest.

## Measuring

`cargo run -p xtask -- measure` takes Phase 9's scorecard rows for Oriel the way the
scorecard took them, so a change can be measured again in the same units. It replaced the
scratch drivers Phase 9 used. From `apps/oriel`:

```sh
cargo run -p xtask -- bundle
cargo run -p xtask -- measure view --rounds 3          # the bundle in target/release/bundle
cargo run -p xtask -- measure scroll idle \
  --app base=/tmp/base/oriel --app mine=/tmp/mine/oriel   # an A/B, interleaved
```

| Row | What runs | What it reports | About |
| --- | --- | --- | --- |
| `cold-start` | View on the fixture's `stills/`, a fresh data folder | Launch to the first thumbnails; the stills listed; the app's CPU time to then | 3 s |
| `fill` | The same, `ORIEL_SPIKE_FILL=1` | Thumbnails made per second; stills without one; CPU time | 90 s |
| `scroll` | The fill's folder (its first screen evicted): 60 s at rest, the scroll at 5,000 px/s, 60 s at rest, 20 viewer steps | The warm start; memory and CPU 60 s after opening and after the scroll; frame times, long frames and CPU time in the scroll; the steps | 5 min |
| `warm-start` | The cold start's folder (its first screen on disk), 100 s at rest | The warm start; CPU from 30 to 90 s after the first thumbnails | 2 min |
| `video` | `mpv_spike sweep` on the first 10 videos of each codec, with a bundle's own libmpv | Open, exact and fast seek, medians per codec | 1 min |
| `library` | The Library spike, 100,000 rows, the scroll at 30,000 px/s | Sorts, scroll, selection, memory | 2 min |
| `idle-view`, `idle-tidy`, `idle-sync` | Each mode with nothing open | CPU from 30 to 90 s after launch; memory | 90 s each |
| `sync` | `oriel-core-sync`'s `sync_bench` example: plan, then push, of `--sync-source` (the smoke fixture) with a fresh hash cache | Plan and push times; the plan's counts | seconds |
| `tidy` | The fixture added as a root, on Overview | Launch to a finished Overview (the app and its ffmpeg and ffprobe quiet for 5 s); CPU time; memory; CPU at rest after; the catalog's counts | 6 min on the 21k fixture |

`view` runs the four View rows, `idle` the three modes, and `all` every row (Sync only with
`--sync-url`). A row that reuses another's data folder brings it along: `scroll` runs `fill`, and
`warm-start` runs `cold-start`.

- **Apps.** `--app [<label>=]<path>` takes an `Oriel.app` or a binary, A, B… unless labelled.
  With several, each round interleaves them, A, B then B, A, for every row. `video` and `sync`
  run a tool built from source: for a binary, the `examples/mpv_spike` and `examples/sync_bench` beside it
  (a cargo target's `release/` folder has both once built), so an A/B measures each side's own
  code; otherwise the workspace's, built in release before the first round. The Library and Tidy
  rows bring the window to the front, where GPUI draws it: `open -a` for a bundle, System Events
  by process id for a binary.
- **Output.** `--out <folder>` (default `/tmp/oriel-measure/run-<seconds>`). `<app>/r<round>/`
  holds each run's data folder, the spike's log, the app's stderr and `<row>.json`: every event,
  the readings from outside at each, the exit code and the load average before. `summary.md` is
  the table printed at the end, each measure's median with its spread (min–max) per app and each
  app against the first; `summary.json` has the same numbers round by round. Both are rewritten
  after each round, so a series cut short still has a table.
- **What it reads.** The spikes' own events and memory, as the scorecard did (a spike moves on
  the moment it writes a reading, so its own is the one at rest); CPU time, resident memory and
  footprint from outside through `proc_pid_rusage`, at each event and for the modes at rest; the
  `footprint` tool only at rest, never while something is timed; the Tidy catalog's counts, read
  with `oriel-core-tidy`'s own reader once the app has quit. Each launch drops the shell's `ORIEL_*` variables; `--env K=V` adds one to
  every launch. `--fixture` moves View's, video's and Tidy's fixture (the 21k fixture by default);
  Tidy's must be in `~/.latch-works/oriel-fixtures`, which the run's data folder's `sandbox`
  links to.
- **Sync** needs `--sync-url`, and refuses any URL but `http://127.0.0.1` or
  `http://localhost` (or `https://`), with no credentials; `--sync-token` defaults to the e2e
  stack's. It pushes into the target as it finds it, so only the first push into a fresh target
  uploads; the plan's counts show which it was. For the scorecard's push into an empty target,
  start `e2e/scripts/start-pane-view.ts` before each run (`--rounds 1`): it drops and recreates
  the `latch_works_e2e` database, and each push writes the smoke fixture's 247 files to the
  `latch-works-e2e` bucket on the local RustFS. Nothing goes to a remote URL.

The spikes' variables, for a run by hand, are documented at the top of each spike:
- View's in `crates/mode-view/src/spike.rs`; `ORIEL_SPIKE_WORKFLOWS=1` times each sort order,
  Shuffle, Refresh and comic mode in place of the scroll and the steps;
- the Library's in `crates/mode-tidy/src/spike.rs`;
- Tidy's pages in `crates/mode-tidy/src/page_spike.rs`: `ORIEL_SPIKE_TIDY=<log>` runs page
  switches, sorts, typing, filters, the Inspector, list and grid scrolls, Duplicates' sets, its
  version grid's scroll, the loupe and a rescan on the root Tidy shows, each step with its CPU
  time on the main thread and in all; `ORIEL_SPIKE_TIDY_ONLY=pages,rescan,redraw,
  library,grid,duplicates` picks groups, `ORIEL_SPIKE_TIDY_SETS=<n>` steps through that many of
  Duplicates' sets (10), reading memory every 50, and `ORIEL_SPIKE_TIDY_HOLD=1` keeps the app open;
  `keep`, only when named, decides that many sets for real, so only on a copy;
- the shell's in `crates/app/src/spike.rs`: `ORIEL_SPIKE_SHELL=<log>` rests, then times each
  mode switch and Settings at each section.

`mpv_spike`'s own switches mirror the app: `ORIEL_SPIKE_SILENT=1` (a preview with sound off),
`ORIEL_SPIKE_SEEKS=1` (the sweep's tiles decoded as the viewer's video is, to time its seeks),
`ORIEL_SPIKE_PREWARM=<ms>` (an engine started that long before the first open, as hovering a video
tile does), `ORIEL_SPIKE_PRIME=<ms>` (an engine started and primed that long before, as View
showing a folder with videos does; it plays nothing, and makes its clip once with the pinned
ffmpeg, in the temp folder), `ORIEL_SPIKE_WARM=<video>` (the first open on an engine a player
gave back) and `ORIEL_SPIKE_REST=<seconds>` (the footprint after that rest). Three more make its
engine differently from the app's: `ORIEL_MPV_RENDER=sw` (the software renderer),
`ORIEL_MPV_LEAD_MS=<ms>` (how early frames are handed out) and `ORIEL_MPV_OPTIONS=name=value,…`
(more mpv options). Run it with `cargo run --release -p oriel-mode-view --example mpv_spike --
<single|tiles|sweep|errors|verify|colour|rest|twice|drag>`; `twice <video> <gap ms>` and
`drag <video> <gap ms>`, with `ORIEL_SPIKE_SEEKS=1`, watch the picture through two exact seeks
that far apart and through a drag that far after a click, where a second core shows a seek's
picture first: it must never go back to an older picture, and a drag must show its first
keyframe as soon as it does without the switch; `rest <seconds>` opens nothing and prints the
footprint every 5 s: with `ORIEL_SPIKE_PRIME=0`, what a primed engine holds while it waits and
after it shuts down.

Phase 9's scorecard, and how its rows map to these, is in
[docs/research/oriel-rs/scorecard.md](../research/oriel-rs/scorecard.md) under "Run it again".

Tidy's engine has two timers of its own, headless, in `oriel-core-tidy`'s examples:

```sh
# The scan and analysis pass by pass (wall, CPU in the app and in ffmpeg, cores busy), Overview's
# and Duplicates' queries, memory after; --rescans n, --probe (a UI-priority thread's lateness),
# --changes (Convert, Shrink, Clean up, Tidy up and their undos, on a copy), --hold <s>.
cargo run --release -p oriel-core-tidy --example tidy_timing -- <root> <data-folder> [flags]
# Per still, at several counts at once, checking every round makes the same results:
# fingerprint (decode and pHash), probe (header), convert (decode and AVIF encode) or look (a
# closer look's decode and averaging).
cargo run --release -p oriel-core-tidy --example stills_timing -- \
  fingerprint|probe|convert|look <folder> <scratch> 4,8,18
# The Mac's hardware AVIF route against libvips and the catalog's stored prints, still by still,
# reading the files only and printing numbers only, and its CPU per kind of still.
cargo run --release -p oriel-core-tidy --example avif_hardware_check -- \
  check|time <catalog> <lanes> <every nth still> [rounds] 2>/dev/null
# Each video's fingerprint frames, made one ffmpeg run per keyframe and five single runs, checked
# byte for byte against each other and timed.
cargo run --release -p oriel-core-tidy --example video_frames -- <folder>
# Spot variants against a copy of a catalog (plan 061), numbers only: copies generates copies of
# its stills and videos, measure reports before and after on a half of the owner's decisions or on
# those since a date, and library the open sets, bytes, CPU per phase, catalog growth and how close
# the pairs left as copies came. Reads the library, changes only the scratch folder. Report CPU
# time, or alternate old and new runs: other work moves wall time.
cargo run --release -p oriel-core-tidy --example dup_precision -- \
  copies|video-copies|library <catalog> <scratch>
cargo run --release -p oriel-core-tidy --example dup_precision -- \
  measure <catalog> <scratch> train|test|all|since:<YYYY-MM-DD>
```

The root must be one Tidy admits: a data folder whose `sandbox` links to the fixtures' folder, as
the `tidy` row does, or a copy under that `sandbox` for `--changes`.

Sync's timer is `oriel-core-sync`'s `sync_bench` example (the `sync` row's), against the e2e
Pane View, which it refuses to leave this machine for:

```sh
# Push at a fixed upload width (1 to 8), or adaptive (auto, the default). The JSON line's
# "widths" lists each width the queue ran at, as [ms from the first upload, width].
cargo run --release -p oriel-core-sync --example sync_bench -- push <source> <hash-cache> auto|N
# Plans, then prunes; "prune_ms" is the prune alone.
cargo run --release -p oriel-core-sync --example sync_bench -- prune <source> <hash-cache>
# A slow link for the adaptive width: listens on 127.0.0.1:<listen> and forwards to
# 127.0.0.1:<upstream> with the upload direction held to <bytes/s> across every connection.
cargo run --release -p oriel-core-sync --example throttle_proxy -- 9100 9000 2000000
```

To push through the proxy, start the e2e Pane View with `S3_ENDPOINT=http://127.0.0.1:9100`
(`E2E_SKIP_BUILD=1 S3_ENDPOINT=… pnpm --filter @latch-works/e2e exec tsx
scripts/start-pane-view.ts`): the upload URLs it signs then go through the proxy to the local
RustFS, and the signatures still hold, since the proxy passes the bytes and the Host header
through unchanged. Each start recreates `latch_works_e2e`, so restart it before each push that
should upload everything.

Reports carry numbers only: the owner's library is never screenshotted or uploaded.
