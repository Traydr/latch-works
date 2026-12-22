# Oriel's builds: time and disk writes

How Oriel's Rust builds are kept quick and light on the SSD, how to install Kache, the build cache
that makes a second worktree cheap, and what was measured. Running and packaging Oriel is in
[oriel.md](oriel.md).

## Working on Oriel

- **Test the crate you are changing**, in `apps/oriel`: `cargo test -p oriel-core-domain`. An edit
  followed by a build of every test program writes about 2 GB, because each program links again and
  the compiler saves its incremental state; one small crate's tests write about 0.1 GB.
- **Run `pnpm oriel:check` once, at the end.** It also covers the crates that depend on yours.
- **Leave incremental compilation on.** Turning it off cut an edit's writes from 1.9 to 1.2 GB but
  doubled its build from about 5 s to about 9 s.
- **Debug builds have little debug info**, set by `[profile.dev]` in `apps/oriel/Cargo.toml`: line
  numbers for Oriel's crates and nothing for dependencies. Panics still name files and lines. For a
  debugger, `CARGO_PROFILE_DEV_DEBUG=full cargo build -p oriel` builds Oriel's crates with all of it.

## Kache

[Kache](https://github.com/kunobi-ninja/kache) is optional, and set up per machine rather than in
this repository. It keeps compiled crates in one cache, and a new worktree gets them as
copy-on-write clones instead of compiling them again. It helps new worktrees and clean builds, not
repeated edits in one checkout.

### Install it on macOS

```sh
brew install kunobi-ninja/kunobi/kache
kache init --no-shell --no-service
kache config set --global cache.local_max_size 20GiB
kache doctor --probe
```

- `kache init` writes `~/.cargo/config.toml`, so Kache is on for every Rust project on the machine.
  `--check` previews the changes.
- `--no-shell` leaves `~/.zshrc` alone and `--no-service` adds no login item. Kache's background
  process starts when a build needs it.
- The size limit is for the cache in `~/Library/Caches/kache`. Without it, the limit is 5% of the
  disk.

Then use `cargo` and `pnpm oriel:check` as before. Give each worktree its own `target/`, which is
Cargo's default. The first build fills the cache; later worktrees reuse it.

By default Kache also deletes build files unused for 30 days and the `target/` folders of deleted
worktrees.

### Check on it, or turn it off

| To | Run |
| --- | --- |
| See the hit rate and time saved | `kache stats` |
| See why the last build missed the cache | `kache explain` |
| Build once without it | `KACHE_DISABLED=1 cargo build` |
| Check the setup | `kache doctor` |

If a build says it could not execute `kache`, the program running it does not have
`/opt/homebrew/bin` on its `PATH`.

To remove Kache, first take its lines out of `~/.cargo/config.toml` (`rustc-wrapper`, and
`HOST_CC`, `HOST_CXX` and `CC_KNOWN_WRAPPER_CUSTOM` under `[env]`), or delete the file if it holds
nothing else: Cargo fails while it names a missing Kache. Then:

```sh
kache daemon stop
brew uninstall kache
```

## Measurements

Taken on 2026-12-22 on an M5 Pro with 18 cores, macOS 27.3, Rust 1.99.1 and Kache 2.5.1. "Written"
is the change in the SSD's own counter, so it includes the little that other programs wrote. Most
figures are from one run, so read small differences as noise. A clean build is
`cargo test --workspace --no-run` and then `cargo clippy --workspace --all-targets`.

The debug info settings:

| Clean build | Full debug info | None for dependencies | Also only line numbers for Oriel (now) |
| --- | ---: | ---: | ---: |
| Time | 101 s | 81 s | 78 s |
| Written | 9.3 GB | 7.2 GB | 5.9 GB |
| `target/` | 8.0 GB | 5.8 GB | 4.6 GB |

Kache, with those settings, in two copies of the same code:

| | Without Kache | First build with Kache | Second worktree with Kache |
| --- | ---: | ---: | ---: |
| Time | 88 s | 92 s | 19 s |
| Written | 6.1 GB | 7.5 GB | 2.3 GB |
| Disk space used | 4.7 GB | 4.2 GB | 1.9 GB |

A worktree whose code differs reuses less. After an edit, building every test program wrote 1.9 GB
without Kache and 1.9 to 2.3 GB with it, and the first edit in a worktree took 12 s rather than 5.
Oriel's formatting, Clippy and test checks passed the same in the worktree built from the cache.

To read the SSD's counter, `brew install smartmontools`, then run `smartctl -A disk0` before and
after a build. One data unit is 512,000 bytes. "Percentage Used" is how much of the drive's rated
life is gone; it read 1% after 18.6 TB.

## Looked at and not used

- **[Blaze](https://github.com/indexable-inc/blaze)** replaces the whole Rust compiler. Version
  0.20261202.0 could not check a valid format string in `oriel-core-domain` and had not finished
  checking the app after four minutes, using up to 10 GB of memory. 0.20261203.1 did not start a
  check, because its toolchain files did not match. Worth another look once it matures.
- **sccache** hardly cut writes in a
  [test of 100 projects on a Mac](https://hackernoon.com/how-mitts-makes-parallel-rust-builds-faster-than-cargo),
  run by the author of a competing tool: 556 GB against Cargo's 641. Not tried on Oriel.
- **Cranelift**, a faster compiler backend for debug builds, needs nightly Rust, and Oriel pins a
  stable release.
- **A RAM disk for `target/`** would avoid nearly all the writes, but it takes memory and is empty
  after a restart.
