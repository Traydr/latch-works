<#
Fetches the libraries and ffmpeg Oriel Blood loads on Windows, into the Rust workspace's own folders
(git ignores them): libmpv, libvips, libavif and its DLLs, ffmpeg and ffprobe. The addresses and
SHA-256 hashes are read from the Rust xtask's pins, and nothing is unpacked before its hash matches.

    pwsh -File tools/fetch-windows.ps1            # all of them, about 700 MB on disk
    pwsh -File tools/fetch-windows.ps1 libvips    # one: libmpv, libvips, libavif or media-tools
#>
param([ValidateSet('libmpv', 'libvips', 'libavif', 'media-tools')][string[]]$Sets = @('libvips', 'libavif', 'libmpv', 'media-tools'))
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$oriel = (Resolve-Path (Join-Path $PSScriptRoot '..\..\oriel')).Path
$pins = Get-Content -Raw (Join-Path $oriel 'crates\xtask\src\pins.rs')
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
$work = Join-Path ([IO.Path]::GetTempPath()) "oriel-blood-fetch-$PID"
New-Item -ItemType Directory -Force $work | Out-Null

function Get-Pin([string]$constant) {
    $at = $pins.IndexOf("pub const ${constant}:")
    if ($at -lt 0) { throw "pins.rs has no $constant" }
    $text = $pins.Substring($at, [Math]::Min(2500, $pins.Length - $at))
    if ($text -notmatch '"(https://[^"]+)"') { throw "$constant has no address" }
    $url = $Matches[1]
    if ($text -notmatch 'sha256: "([0-9a-f]{64})"') { throw "$constant has no hash" }
    [pscustomobject]@{ Url = $url; Sha256 = $Matches[1] }
}

# Downloads one archive, checks it, and unpacks it into a folder of its own.
function Expand-Pinned([string[]]$urls, [string]$sha256, [string]$name) {
    $file = Join-Path $work ($name + '.download')
    foreach ($url in $urls) {
        & "$env:SystemRoot\System32\curl.exe" -fsSL --retry 2 -o $file $url
        if ($LASTEXITCODE -eq 0) { break }
    }
    if ($LASTEXITCODE -ne 0) { throw "$name could not be downloaded from $($urls -join ' or ')" }
    $got = (Get-FileHash -Algorithm SHA256 $file).Hash.ToLowerInvariant()
    if ($got -ne $sha256) { throw "$name has SHA-256 $got, not the pinned $sha256" }
    $folder = Join-Path $work $name
    New-Item -ItemType Directory -Force $folder | Out-Null
    & $tar -xf $file -C $folder
    if ($LASTEXITCODE -ne 0) { throw "$name could not be unpacked" }
    Remove-Item $file
    $folder
}

# Copies the named files, wherever they are in `$from`, into a fresh `$to`.
function Copy-Named([string]$from, [string[]]$names, [string]$to) {
    New-Item -ItemType Directory -Force $to | Out-Null
    foreach ($name in $names) {
        $found = Get-ChildItem -Recurse -File $from | Where-Object Name -EQ $name | Select-Object -First 1
        if (-not $found) { throw "$from has no $name" }
        Copy-Item -Force $found.FullName (Join-Path $to $name)
    }
}

try {
    foreach ($set in $Sets) {
        switch ($set) {
            'libvips' {
                $pin = Get-Pin 'WINDOWS_LIBVIPS'
                Copy-Named (Expand-Pinned $pin.Url $pin.Sha256 'libvips') @('libvips-42.dll') (Join-Path $oriel '.vendor\libvips-windows')
            }
            'libmpv' {
                $pin = Get-Pin 'WINDOWS_LIBMPV'
                Copy-Named (Expand-Pinned $pin.Url $pin.Sha256 'libmpv') @('libmpv-2.dll') (Join-Path $oriel '.libmpv\current')
            }
            'media-tools' {
                $pin = Get-Pin 'WINDOWS_MEDIA_TOOLS'
                $to = Join-Path $oriel '.media-tools\win32-x64'
                Copy-Named (Expand-Pinned $pin.Url $pin.Sha256 'media-tools') @('ffmpeg.exe', 'ffprobe.exe') $to
                if ($pin.Url -notmatch '/download/([^/]+)/') { throw 'the ffmpeg address names no version' }
                Set-Content (Join-Path $to 'pin.json') (@{ version = $Matches[1]; url = $pin.Url; sha256 = $pin.Sha256 } | ConvertTo-Json)
            }
            'libavif' {
                $at = $pins.IndexOf('pub const WINDOWS_LIBAVIF: [')
                $text = $pins.Substring($at, $pins.IndexOf('];', $at) - $at)
                $packages = [regex]::Matches($text, '(?s)name: "([^"]+)",\s*version: "([^"]+)",\s*sha256: "([0-9a-f]{64})",\s*dlls: &\[([^\]]+)\]')
                if ($packages.Count -ne 11) { throw "read $($packages.Count) of libavif's 11 packages from pins.rs" }
                foreach ($package in $packages) {
                    $name = $package.Groups[1].Value
                    $file = "mingw-w64-ucrt-x86_64-$name-$($package.Groups[2].Value)-any.pkg.tar.zst".Replace('+', '%2B')
                    $dlls = [regex]::Matches($package.Groups[4].Value, '"([^"]+)"') | ForEach-Object { $_.Groups[1].Value }
                    $urls = @("https://repo.msys2.org/mingw/ucrt64/$file", "https://mirror.msys2.org/mingw/ucrt64/$file")
                    Copy-Named (Expand-Pinned $urls $package.Groups[3].Value "avif-$name") $dlls (Join-Path $oriel '.vendor\libavif-windows')
                }
            }
        }
        "fetched $set"
    }
} finally {
    Remove-Item -Recurse -Force $work
}