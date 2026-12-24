# What building this in Blood was like

Blood 0.0.22, macOS arm64. Disk: 489.8 GiB free before starting; the toolchain is 223 MB in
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

**Standard library and packages**

- `std.sys.Fs.write` creates files as 0600. Use `open_mode_os(…, 0o644)` for files the owner keeps.
- `std.rt` atomics are closed to users; `runtime` uses libSystem's `OSAtomic*` and
  `os_sync_wait_on_address`.
- `bsqlite` has no TEMP tables, named parameters, `PRAGMA data_version`, custom collations or
  correlated subqueries (`IN (SELECT …)` works). It is fast: 20,000 inserts in 0.14 s.
- `http.Client` buffers request bodies, so streamed uploads are written on `http.Socket`.
- C varargs on Apple arm64: fill all eight integer registers of an `@indirect` call, and later
  arguments land where `va_arg` reads. Pass doubles with `.to_bits()`.
- `dbg` disappears in release builds. Tests build unoptimised unless `--release`, 10 to 20 times
  slower for scans.

**`ui`**

- Only the left mouse button arrives, the menu bar is fixed (App and Edit), and there is no masked
  text field and no query for the system's appearance.
- Events are routed by running `draw` again in part, so `draw` must not keep books.
- `v.key` beats a focused field: hold editing keys back while typing. `?` arrives as text with Shift.
- `Effect.Animate` with `Prop.Scroll` does nothing: call `w.eph.scroll_by`.
- `v.last_id()` is the last child; `v.scope_id().child(key)` names a node reliably.
- Translucent colours blend in linear light: use `Color.over_srgb`.
- `WindowHost` cannot be shared with workers, so `kit.Waker` binds `blood_ui_post_event` itself.
