# Oriel in Blood

Oriel, in [Blood](https://blood-lang.org) 0.0.25 with Blood's own `ui` package. It takes over from
[the Rust app](../oriel), which is frozen and stays until
[this list](../../docs/adr/0003-oriel-moves-to-blood.md) is done. It is for Apple silicon Macs, and runs
on Windows x64 with some [gaps](#windows).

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
blood run               # builds the app and opens it
blood build             # writes it to ./app

blood test pkg/view     # one package
blood test              # all of them
blood check && blood lint
```

The root `package.blood` is what makes the app the default here. Run it from inside this repository, or
it does not find its libraries.

`ORIEL_OPEN=<file or folder>` opens View on it. `ORIEL_SCRIPT` plays input and takes pictures, and
`ORIEL_HEADLESS=1` does that with no window; [script.blood](pkg/app/script.blood) lists the steps:

```sh
ORIEL_DATA_DIR=/tmp/scratch ORIEL_HEADLESS=1 ORIEL_SCRIPT='idle; shot /tmp/view.png' blood run
```

Blood keeps what it has built, and the packages it fetched, in `~/.cache/blood`. With `--db .blood/x`
it builds in this folder's `.blood` instead. Both can be deleted, and both grow to a GB or two.

## Update Blood

```sh
blood update --check                  # is there a newer one?
blood update                          # installs it beside the old one and makes it the default
export BLOOD_TOOLCHAIN=local          # use it here before workspace.blood pins it
blood pkg update                      # moves package.lock to the packages of that release
blood rewrite --to <new> --from <old>              # shows what its migrations would change
blood rewrite --to <new> --from <old> --apply --allow-dirty   # does it, and moves the pin
unset BLOOD_TOOLCHAIN
```

The notes `rewrite` prints match on a method's name alone, so most are about other types. Read the
[release notes](https://github.com/anomalyco/blood/releases) for changes that still compile, run
every test, and compare `ORIEL_SCRIPT` pictures from the old and new build: the tests do not cover
which control gets a key.

## Windows

It needs Visual Studio's C++ tools with Windows SDK 10.0.22621, LLVM 21, and PowerShell 7. Install
Blood per user with its `tools/install/install.ps1`, then from `apps/oriel-blood`:

```powershell
pwsh -File tools/fetch-windows.ps1    # libvips, libavif, libmpv and ffmpeg, about 600 MB
blood pkg fetch                       # Blood's own packages, once
. ./tools/windows-env.ps1             # this shell uses the SDK Blood accepts
blood build oriel.app.main -o build/oriel.exe
$env:ORIEL_DATA_DIR = "$env:TEMP\oriel-scratch"; ./build/oriel.exe
blood test pkg/tidy --timeout 900     # its longest tests take a minute or two
```

Newer SDKs do not build; [NOTES.md](NOTES.md) says why. Data goes to
`%USERPROFILE%\.latch-works\oriel-blood`. Missing there, next to the Mac:

- Holding empties into the Recycle Bin, batch by batch, but a batch stays held when it is larger than the
  bin, has a path over 260 characters, or its drive has no bin or has it off: Windows would delete it
  for good. Such a batch can be deleted permanently from the message, or taken out by hand. A batch with a
  file open in another program stays too; deleted permanently, only the open file stays.
- Tidy refuses volumes that give no file identity. Its tests make a folder stand in for a second disk;
  between two real ones it has only been tried by hand, before read-only files could move across.
- No network folders (`\\server\share`), and a running ffmpeg cannot be paused.
- No hardware AVIF decoding, and no HEIC or BMP pictures.
- Number keys follow the character typed, so a French keyboard needs Shift.

## Install on a Mac

```sh
blood build oriel.app.main -o build/oriel
blood run oriel.bundle.main -- dmg    # build/Oriel.app and build/Oriel-<version>-arm64.dmg
open build/Oriel-*.dmg                # quit Oriel, then drag it onto Applications
```

Without `dmg` it stops at the app. The app is about 185 MB, 127 MB of it ffmpeg and ffprobe, the image
83 MB, and it needs nothing from this repository. It takes Xcode's command-line tools. The app is called
Oriel, as the Rust app was, with an id of its own (`dev.traydr.latchworks.oriel-blood`).

`installer/macos` has the image's window: `background.svg` is the art, the two PNGs are that art at one and
two times its size, and `window.ds_store` is what Finder keeps about the window, its size and where the
icons stand. To move them, make a writable copy (`hdiutil convert build/Oriel-*.dmg -format UDRW -o
/tmp/oriel.dmg`), open it, arrange it in Finder, eject it, and copy its `.DS_Store` over that file.

It is signed ad hoc. A Mac that downloads it refuses it the first time: open it once, then allow it under
System Settings › Privacy & Security. `licenses/` has the texts the packages owe, beside those the
libraries bring; `NOTICE-macos.txt` is about the exact ffmpeg packed and changes with it.

## Install on Windows

With what [Windows](#windows) needs, a .NET SDK, 8 or later, and the libraries fetched:

```powershell
pwsh -File tools/package-windows.ps1    # build/Oriel-<version>-win-x64-Setup.exe
```

Quit Oriel, then run the Setup.exe. It installs for you alone, to `%LOCALAPPDATA%\Oriel`, and asks for no
administrator. It has the Rust app's id, so it offers to update that app and takes its place, shortcuts and
all; choose Update, as the button already chosen is Cancel. Setup ends an Oriel that is still open by force.
Uninstall it in Settings › Apps, which leaves your data.

The Setup.exe is about 250 MB and installs 610 MB, 430 MB of it ffmpeg and ffprobe. It is not signed, so
Windows warns about a copy that was downloaded: "More info", then "Run anyway". It is Velopack's, by the
release the Rust app used, which the script downloads and checks. The `NOTICE-windows.txt` files in
`licenses/` are about the exact ffmpeg, libmpv and libvips packed and change with them.

To try the installer beside an Oriel you use, give it another id:
`-PackId OrielSetupTest -Version 9.9.9`. Set `ORIEL_DATA_DIR` before you run that one, or it opens your own
data.

## Where data goes

`~/.latch-works/oriel-blood`, or the folder `ORIEL_DATA_DIR` names. The Rust app's data, in
`~/.latch-works/oriel`, is never opened. Sync's API token is encrypted in `sync/`, with its key in a
file beside it that only you can read. That keeps it out of plain sight, not from programs you run.

## Safety

- Tidy changes files in the folders you add to it. Adding one only scans it. What Tidy takes out goes to
  Holding, and Undo brings it back until you empty Holding. It refuses both apps' own data, and folders
  that hold or lie in one you added before.
- The Rust app and this one know nothing of each other. Do not tidy one folder in both.
- With `ORIEL_DATA_DIR` set, as every check and test does, Tidy keeps to that folder's `sandbox/` and the
  temp folder.
- Emptying Holding moves its files to the Trash. With Settings › Tidy › "Delete permanently" on, or after
  the Trash refused them, it deletes them for good instead, once you confirm. Undo cannot bring those back.
  Forgetting a folder empties its holding by the same setting.
  If more is held by then than you were asked about, nothing is deleted.
- View only reads the folders it shows.
- Sync talks to the server you name, and pushing and pruning change what is there. Blood's TLS and
  cryptography have not been audited: use a test server.

## Missing next to the Rust app

Shell:

- The menu bar has only what `ui` puts there: no File or Help menu, and no commands of the modes.
  About is in Settings › General instead.
- No right-click menus anywhere: `ui` reports only the left button.
- A second copy on the same data refuses to start and says so on stderr, so from Finder or a
  Windows shortcut it looks as if nothing happened. It does not pass the file it was asked to open to the first copy.
- No progress on the Dock icon.
- No offer to move to Applications.
- Scroll bars show the place but cannot be dragged.
- About names the licences but does not show their texts. The bundle has those of the libraries.

View:

- Folders cannot be dropped on the window.
- Quick Look is a picture over the window, not the system's panel.

Tidy:

- Without ffmpeg, a scan finishes early and leaves videos and sound out without a word, as in the
  Rust app. Only a packaged app finds ffmpeg from outside this repository.
- Folders are checked for symlinks right before each change, not in the same step.

Sync:

- HTTPS works with TLS 1.3 servers only.
- Tokens are not kept in the Keychain; see "Where data goes".

Never tried: a real Pane View server, VoiceOver, and a power cut during a change. Tidy uses the system
Trash only when `ORIEL_DATA_DIR` is unset; otherwise `<data>/sandbox-trash` stands in for it.
