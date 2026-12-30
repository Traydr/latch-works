# What building this in Blood was like

Written on Blood 0.0.22, macOS arm64; since moved to 0.0.25. Disk: 489.8 GiB free before starting; the toolchain is 223 MB in
`~/.blood`, fetched packages about 180 MB in `~/.cache/blood`, and each build store
(`.blood/<name>`) 100 to 400 MB.

## Problems and workarounds

**Packages and capabilities**

- A package that calls C needs `allow_ffi: true` on every `Dep` along every path to it, not only the
  nearest. The refusal names the callee ("does not declare capability `.Ffi`"), not the edge.
- One file that does not parse, or one bad manifest, stops every package's tests. Working in a copy
  of the workspace gets around it.
- `extern service`s can only be provided in `main` or a test, so everything between says
  `needs { … }`. `provide { std.Unsafe, X }` is refused with a misleading message; nest them.
- A batch glob that matches no file is an error, and workspace members cannot be symlinks.
- A file named `*_spec.blood` counts as a test: `check` passes and `build` drops it.
- `package.lock` refuses capabilities a dependency's own dependency uses until `workspace.blood`
  grants them, so `http` needs three grants.

**Language**

- `check` can pass where `test` refuses, mostly for views: a `view str` passed straight to a service
  operation (`view_escapes`), or a comprehension over calls that return views (`LenderKilled`).
- Trait methods cannot declare `needs`. Closures cannot be stored, name an error type, or be
  captured by another worker's closure: pass literals, return a `Result`, or `fork` a named function.
- Linear values (channels, tasks, bare `Fd`s) cannot be captured by `fork`. Wrap them in a plain
  struct of mutexes, or borrow them from named, joined forks.
- `try` cannot wrap a call with two failure types.
- `priv fn T.method` is private to its file, a private free function to its package.
- `blood fmt` does not exist yet.
- `a ?? b is .Some(x)` parses as `a ?? (b is .Some(x))`. `assert x is .Y(v)` does not bind `v` after
  it.
- A failed assertion skips the `defer`s around it, and an error that escapes a test shows only a tag
  number: catch it by type to see why.
- `catch` arms need the type's full name (`oriel.paths.LockError.Taken`).
- `errdefer f(move x)` counts as a move even if `x` is moved later. `for x in [a, b]` moves both.
- A closure parameter of the wrong type is reported as "closure is second-class" at the call.
- An `@c_fn` callback runs on a thread that is not Blood's and cannot need a service with `@indirect`
  operations: put what it calls in a second `extern service`.

**Standard library and packages**

- `std.sys.Fs.write` creates files as 0600. Use `open_mode_os(…, 0o644)` for files the owner keeps.
- `std.rt` atomics are closed to users; `runtime` uses libSystem's `OSAtomic*` and
  `os_sync_wait_on_address`.
- `bsqlite` has no TEMP tables, named parameters, `PRAGMA data_version`, custom collations or
  correlated subqueries (`IN (SELECT …)` works). It is fast: 20,000 inserts in 0.14 s.
- `http.Client` buffers request bodies, so streamed uploads are written on `http.Socket`.
- `http.Client.Reactor` keeps connections, and never sends a POST again when the server had closed the
  one it went out on; `post_item` in `sync/client.blood` does.
- An `http.Socket` over TLS is no use after a read that ran into its deadline: the next request on it hangs.
  Over plain TCP it goes on.
- C varargs on Apple arm64: fill all eight integer registers of an `@indirect` call, and later
  arguments land where `va_arg` reads. Pass doubles with `.to_bits()`.
- `dbg` disappears in release builds. Tests build unoptimised unless `--release`, 10 to 20 times
  slower for scans.
- The system's environment may not be read from a worker: provide `std.sys.Env.Snapshot`.
- `bsqlite` compares `IN (…)` lists one by one: use `json_each`.
- `bsqlite` reads a whole child table for each parent row deleted when the child's foreign key is its
  `INTEGER PRIMARY KEY`: make such a table `WITHOUT ROWID`. It also reads the whole table for
  `a = ? OR b = ?`, whatever the indexes: use two statements.
- `bsqlite` may look rows up by an index on one column (`files.size`) though a unique one on others fits, once
  a query has a join and several conditions: find the row's id first, and join by that alone.
- `bsqlite` keeps at most 128 MB for a query, what it sorts, groups and joins included, and fails with
  `ResourceLimit` past that. What grows with the library is read a slice of ids at a time (`each_row` in
  `tidy/catalog_sql.blood`) and grouped in Blood; a page deep in a list is found as ids alone first.
- `bsqlite` joins slowly: `files JOIN roots` takes 2 to 10 times as long as `files` alone, and may read all of
  `files` whatever else limits it.
- `bsqlite` fails a commit that brings the log over 262,144 pages (1 GB) with `ResourceLimit`: split big copies.
- `bsqlite` renames no table (`Unsupported` or `Sql`) while the database has any trigger: drop them all, rename, and
  make them again.
- `std.sys.Fs.lock` is `flock`, so two opens in one process also conflict. `std.os.args()` leaves out
  the program's name.
- macOS keeps large freed blocks: call `oriel.media.release_free_memory()` after a burst of decoding.

**`ui`**

- Only the left mouse button arrives, the menu bar is fixed (App and Edit), and there is no masked
  text field and no query for the system's appearance.
- Events are routed by running `draw` again in part, so `draw` must not keep books.
- `?` arrives as text with Shift. App keys that also edit text are held back while a field has focus.
- `Effect.Animate` with `Prop.Scroll` does nothing: call `w.eph.scroll_by`.
- `v.last_id()` is the last child; `v.scope_id().child(key)` names a node reliably.
- Translucent colours blend in linear light: use `Color.over_srgb`.
- A window has 256 image slots and 64 for external textures, so a gallery has to recycle them.
- An IOSurface given to `bind_external` counts as in use (`IOSurfaceIsInUse`) until its place shows another and the
  graphics card is done with it. View's player goes by that to draw into one again: check it (`UiExternalOwner` in
  `metal_mac.m`) when moving to a newer `ui`.
- `image_styled` ignores `radius`: clip with a rounded parent. There are no scroll bars.
- A focused text field takes ↑, ↓ and its editing keys before `v.key` does (since 0.0.23): bind them on
  the field with `v.on_key`, straight after it.
- `ui` tells of a new window size only if the last draw read the size through the view (`v.width()`).
  Otherwise it lays the old page out again and drops the event.
- KeyUp goes only to the focused control. An overlay with `blocks_input` cuts off the window's keys.
- Bare keys arrive as text without a key code, chords as key events.
- A canvas stroke with a `drift` has `ui` draw the whole window at every refresh of the display for as long
  as it is there, even when the window is covered. `kit`'s spinner turns in steps of its own instead.
- `ui` does not say when its window is covered or shows again, nor does the poll return then: `app` asks
  the window, and has the system's notice of it wake the loop.
- Headless runs draw without a frame limit, which costs about one core: measure CPU in a window.
- `ui` does not tell macOS that an app is at work. One hidden or covered for half a minute or more is then
  napped (App Nap), its workers with it: threads at priority 4, slow timers and disk. `hold_awake` in `app`
  tells it while a worker has work. Tools the app starts are not napped.
- `WindowHost` cannot be shared with workers, so `kit.Waker` binds `blood_ui_post_event` itself.

## Windows

Tried on Blood 0.0.25, Windows 11 x64, LLVM 21, Visual Studio 2026. The compiler, `std`, `ui` and
`bsqlite` hold up well; most of the work was in our own macOS calls and paths.

- **`ui.desktop` is refused with Windows SDK 10.0.26100**: "inline assembly keyword `__asm__` is not
  allowed on MSVC x86 targets". Its `wchar.h` includes `intrin.h`, and clang's copy has `__asm__`.
  `tools/windows-env.ps1` points at SDK 10.0.22621.
- `blood toolchain install` and `blood toolchain default` say they are not supported on Windows. Use
  `install.ps1` and `BLOOD_TOOLCHAIN`.
- `Fs.symlink` answers ENOSYS. Tests make junctions with `cmd /c mklink /J`.
- `std.path` knows only `/`, so `C:\a` is one name and `C:/a` is not absolute. `oriel.domain` has its
  own.
- `Fs.resolve` keeps the letter case it was given, not the disk's, so compare folders with
  `oriel.paths.is_same_folder` and `is_inside_folder`, which go by file identity.
- `Fs.sync` needs a handle open for writing, which a read-only file does not give: take the flag off first.
- An `@c_fn` callback of another system is linked even when nothing reaches it. Return early in its body
  under `std.os.target()`.
- Every C function called must be in `ffi.symbols` of `package.blood`, or only linking says so.
- `ui` turns Ctrl into `cmd` and the Windows key into `ctrl`, so ⌘ shortcuts work unchanged. A key event
  holds the scan code. Screen positions start at the top left.
- `ui` does not pass on whether Windows is dark, though its C has `blood_win_system_appearance`: `app`
  binds it. Emoji are drawn in one colour. `ui.desktop` has no badge or notifications.
- `ui.desktop.open_files` gives its dialog no owner there, so the window behind still takes clicks and acts on them once
  the dialog is gone. `oriel.runtime.pick_windows_folder` shows the same dialog over the window.
- With `unified_toolbar` `ui` draws minimize, maximize and close itself, 46 points wide and 32 high whatever the
  header's height, dark or light by the window's theme. It gives out no window handle: `appkit.blood` finds it.
- `Process` can kill a tool but not suspend it. A kill reads as signal 9.
- `bsqlite`'s writer takes the whole file for itself until it closes, with no `-shm` beside the log. One
  commit is one write there.
- A layer cannot pass on the calls of a C service (`..` is `layer_service_mismatch`), so tests that need
  to stop inside one do it in C: `oriel_win_test_*` in `runtime_win.c`, off unless a test asks.
- `IFileOperation` deletes for good what the Recycle Bin does not take, and answers success. For a single
  file over the bin's size even `PreDeleteItem` has `TSF_DELETE_RECYCLE_IF_POSSIBLE` set; only
  `PostDeleteItem`, too late, names no new item. A folder is asked about again file by file, without the
  flag, so `runtime_win.c` recycles only folders and refuses every item after the first. A file open
  elsewhere fails in `PostDeleteItem` alone: `PerformOperations` and `GetAnyOperationsAborted` say all is well.
- Blood's programs are `longPathAware`, and in those `IFileOperation` recycles no folder with a path over
  260 characters in it. `ITransferSource::RecycleItem` takes some of them and never deletes; it is not used.
- `Fs.remove` takes a read-only file, a path over 260 characters, and a junction as itself, leaving what it leads
  to. Tried on NTFS only. A file open elsewhere is `Denied`, as a missing permission is;
  `oriel.runtime.is_open_elsewhere` tells them apart. `Fs.list` follows a junction, `facts` does not.
- Programs need `VCRUNTIME140.dll`, which a new Windows does not have. The installer puts it beside the app.
- `ld_flags` takes `/SUBSYSTEM:WINDOWS` but no resource file, and Blood writes a version resource of its own.
  `tools/package-windows.ps1` changes both in the finished program, so a build keeps its console. `ui` shows icon 1
  of the program on the window and the taskbar if there is one.
- `blood profile` shows no memory or counters.
- The tests' verdict cache is off for packages with C, so `tidy` runs in full each time.

## Moving from 0.0.22 to 0.0.25

`blood rewrite` changed two lines and printed 399 notes, none of which applied. By hand:

- `ui.KeyIn` gained `Insert`, the one thing that no longer compiled.
- `EPERM` is now `IoKind.NotPermitted`, not `.Other { code: 1 }`. A `match` with a `_` arm still
  compiles but misses it; three places needed the new name.
- The folder picker's arrows went to its text field instead of its list. Only pictures showed it.

## Against the Rust app

Measured on Blood 0.0.22. Full Tidy scan and analysis of the 21,136-file fixture, in a window, each run on a fresh copy, the
apps alternating (2026-12-24). The first run of each session was slow for either app, so compare
within a column.

| | First run | Later runs | CPU, later runs | Peak memory |
| --- | --- | --- | --- | --- |
| Blood | 135 s | 83 s | 965 s | 2.0 to 2.4 GB |
| Rust | 138 s | 86, 88 and 94 s | 945 to 1,059 s | 2.4 to 2.5 GB |

The two catalogs were equal in every column but `ino`, `ctime_ms` and `last_seen_scan`. Most of the
time goes to libvips, libaom and VideoToolbox, which both apps share, so this says little about the
speed of Blood's own code. Leaving out hardware AVIF decoding doubled the CPU time.

The binary is 12 MB against 28 MB, and a clean build took 10 s.
