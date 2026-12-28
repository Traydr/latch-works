<#
Makes Oriel's installer for Windows, build/Oriel-<version>-win-x64-Setup.exe, from a clone where
`tools/fetch-windows.ps1` has run. It takes what building the app takes, and a .NET SDK, 8 or later.

    pwsh -File tools/package-windows.ps1

It builds the app and puts it with its libraries, ffmpeg and licences in build/package/<id>, as
`oriel.paths` looks for them. Velopack packs that folder, as it did the Rust app, under the same id: Setup.exe
installs to %LOCALAPPDATA%\<id> for this user, and takes over from what is there.

To try the installer without touching an Oriel that is installed, give it another id:

    pwsh -File tools/package-windows.ps1 -PackId OrielSetupTest -Version 9.9.9
#>
param(
    # Names the install folder and, but for Oriel's own, the shortcuts and the entry in Settings › Apps.
    [ValidatePattern('^[A-Za-z][A-Za-z0-9]*$')][string]$PackId = 'Oriel',
    # The app's own, in `pkg/app/launch.blood`, when not given.
    [string]$Version,
    # Stops before Velopack.
    [switch]$StageOnly
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PSNativeCommandUseErrorActionPreference = $false
$here = Split-Path $PSScriptRoot
$rust = (Resolve-Path (Join-Path $here '..\oriel')).Path
$build = Join-Path $here 'build'
$stage = Join-Path $build "package\$PackId"
$downloads = Join-Path $build '.downloads'

# Packs the installer. The release the Rust app's installer was made with.
$vpk = @{
    Version = '1.3.39-g8d2844f'
    Url     = 'https://api.nuget.org/v3-flatcontainer/vpk/1.3.39-g8d2844f/vpk.1.3.39-g8d2844f.nupkg'
    Sha256  = '1a7e031f285768b6418cae43baf98d3bc295510c140a7dc5757bf99af9b78ecf'
}

function Invoke-Tool([string]$program, [string[]]$arguments) {
    & $program @arguments | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path -Leaf $program) failed ($LASTEXITCODE)" }
}

# Copies a file to a path below the stage.
function Add-File([string]$from, [string]$to) {
    if (-not (Test-Path -LiteralPath $from)) { throw "$from is not there: run tools/fetch-windows.ps1" }
    $target = Join-Path $stage $to
    New-Item -ItemType Directory -Force (Split-Path $target) | Out-Null
    Copy-Item -LiteralPath $from $target
}

# The archive a fetched set was made from has to be the one the xtask pins now, and the one its notice names.
function Assert-Pinned([string]$set, [string]$notice) {
    $pin = Get-Content -Raw (Join-Path $rust "$set\pin.json") -ErrorAction SilentlyContinue | ConvertFrom-Json
    $pins = Get-Content -Raw (Join-Path $rust 'crates\xtask\src\pins.rs')
    if (-not $pin -or -not $pins.Contains($pin.sha256)) { throw "$set is not what pins.rs names: run tools/fetch-windows.ps1" }
    if (-not (Get-Content -Raw $notice).Contains($pin.sha256)) { throw "$notice is not about $($pin.url)" }
}

# Windows' own calls to change the resources of a program. Blood's linker takes no resource file.
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;

public static class OrielResources {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr BeginUpdateResourceW(string file, bool deleteOthers);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool UpdateResourceW(IntPtr update, IntPtr type, IntPtr name, ushort language, byte[] data, uint size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EndUpdateResourceW(IntPtr update, bool discard);

    // Puts each resource of a compiled `.res` into the program, over one with the same type, number and language.
    public static void Add(string program, string compiled) {
        IntPtr update = BeginUpdateResourceW(program, false);
        if (update == IntPtr.Zero) throw new Win32Exception();
        bool done = false;
        try {
            byte[] all = File.ReadAllBytes(compiled);
            for (int at = 0; at < all.Length;) {
                int size = BitConverter.ToInt32(all, at), header = BitConverter.ToInt32(all, at + 4);
                // Each is by number here: 0xFFFF, then the number. The first entry is empty and marks the format.
                if (size > 0) {
                    if (BitConverter.ToUInt16(all, at + 8) != 0xFFFF || BitConverter.ToUInt16(all, at + 12) != 0xFFFF) throw new InvalidDataException("a resource has a name");
                    byte[] data = new byte[size];
                    Array.Copy(all, at + header, data, 0, size);
                    IntPtr type = (IntPtr)BitConverter.ToUInt16(all, at + 10), name = (IntPtr)BitConverter.ToUInt16(all, at + 14);
                    if (!UpdateResourceW(update, type, name, BitConverter.ToUInt16(all, at + 22), data, (uint)size)) throw new Win32Exception();
                }
                at = (at + header + size + 3) & ~3;
            }
            done = true;
        } finally {
            if (!EndUpdateResourceW(update, !done) && done) throw new Win32Exception();
        }
    }
}
'@

Push-Location $here
try {
    . (Join-Path $PSScriptRoot 'windows-env.ps1')
    if (-not $Version) {
        $source = Get-Content -Raw 'pkg\app\launch.blood'
        if ($source -notmatch 'pub const VERSION: str = "([^"]+)"') { throw 'pkg/app/launch.blood gives no VERSION' }
        $Version = $Matches[1]
    }
    if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "$Version is not a version of three numbers" }

    '1. The app'
    foreach ($old in $stage, "$stage-setup") { if (Test-Path $old) { Remove-Item -Recurse -Force $old } }
    New-Item -ItemType Directory -Force $stage, $downloads | Out-Null
    # Blood's own packages, at the versions `package.lock` pins: a build alone does not fetch them.
    Invoke-Tool 'blood' @('pkg', 'fetch')
    Invoke-Tool 'blood' @('--db', '.blood/package', 'build', 'oriel.app.main', '-o', 'build/package/oriel.exe')
    Add-File "$build\package\oriel.exe" 'oriel.exe'
    $exe = Join-Path $stage 'oriel.exe'
    # A build is a console program. This one is started from a shortcut, and must open no console.
    Invoke-Tool "$tools\bin\Hostx64\x64\editbin.exe" @('/NOLOGO', '/SUBSYSTEM:WINDOWS', $exe)
    # The window, the taskbar and Explorer all show icon 1. The version replaces the one Blood writes.
    $icon = (Join-Path $rust 'assets\oriel-icon.ico').Replace('\', '/')
    @"
LANGUAGE 0x09, 0x01
1 ICON "$icon"
1 VERSIONINFO
FILEVERSION $($Version.Replace('.', ',')),0
PRODUCTVERSION $($Version.Replace('.', ',')),0
FILEFLAGSMASK 0x3f
FILEOS 0x40004
FILETYPE 0x1
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "040904b0"
    BEGIN
      VALUE "CompanyName", "Traydr"
      VALUE "FileDescription", "Oriel"
      VALUE "FileVersion", "$Version"
      VALUE "InternalName", "oriel"
      VALUE "OriginalFilename", "oriel.exe"
      VALUE "ProductName", "Oriel"
      VALUE "ProductVersion", "$Version"
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x409, 1200
  END
END
"@ | Set-Content -Encoding ascii "$build\package\oriel.rc"
    Invoke-Tool "$kits\bin\$Sdk\x64\rc.exe" @('/nologo', '/fo', "$build\package\oriel.res", "$build\package\oriel.rc")
    [OrielResources]::Add($exe, "$build\package\oriel.res")

    '2. The libraries, ffmpeg and their licences'
    Assert-Pinned '.libmpv\current' 'licenses\libmpv\NOTICE-windows.txt'
    Assert-Pinned '.vendor\libvips-windows' 'licenses\libvips\NOTICE-windows.txt'
    Assert-Pinned '.media-tools\win32-x64' 'licenses\ffmpeg\NOTICE-windows.txt'
    Add-File "$rust\.libmpv\current\libmpv-2.dll" 'libmpv-2.dll'
    Add-File "$rust\.vendor\libvips-windows\libvips-42.dll" 'libvips-42.dll'
    foreach ($dll in Get-ChildItem "$rust\.vendor\libavif-windows\*.dll") { Add-File $dll.FullName "libavif\$($dll.Name)" }
    foreach ($tool in 'ffmpeg.exe', 'ffprobe.exe') { Add-File "$rust\.media-tools\win32-x64\$tool" "media-tools\$tool" }

    # What the app needs of Visual C++'s runtime, which a new Windows does not have. Microsoft lets it be
    # shipped beside a program, and there it takes no administrator to install.
    $runtime = Get-ChildItem -Directory "$studio\VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT" | Sort-Object FullName | Select-Object -Last 1
    if (-not $runtime) { throw "Visual Studio's redistributable C++ runtime is not installed" }
    $needs = & "$tools\bin\Hostx64\x64\dumpbin.exe" /NOLOGO /DEPENDENTS $exe | ForEach-Object Trim | Where-Object { $_ -match '^(vcruntime|msvcp|concrt|vccorlib)\w*\.dll$' }
    foreach ($dll in $needs) { Add-File (Join-Path $runtime.FullName $dll.ToLowerInvariant()) $dll.ToLowerInvariant() }

    $texts = @{
        '..\..\LICENSE'                         = 'oriel\LICENSE'
        'licenses\blood\LICENSE'                = 'blood\LICENSE'
        'licenses\blood\THIRD-PARTY-NOTICES.md' = 'blood\THIRD-PARTY-NOTICES.md'
        'licenses\blood\UNICODE-LICENSE.txt'    = 'blood\UNICODE-LICENSE.txt'
        'licenses\lucide\LICENSE'               = 'lucide\LICENSE'
        'licenses\velopack\LICENSE'             = 'velopack\LICENSE'
        'licenses\ffmpeg\NOTICE-windows.txt'    = 'media-tools\NOTICE.txt'
        'licenses\ffmpeg\LICENSE.md'            = 'media-tools\LICENSE.md'
        'licenses\libmpv\NOTICE-windows.txt'    = 'libmpv\NOTICE.txt'
        'licenses\libvips\NOTICE-windows.txt'   = 'libvips\NOTICE.txt'
        'licenses\libvips\COPYING.LGPLv3'       = 'libvips\COPYING.LGPLv3'
    }
    foreach ($text in $texts.GetEnumerator()) { Add-File $text.Key "licenses\$($text.Value)" }
    foreach ($part in 'media-tools', 'libmpv', 'libvips') { Add-File 'licenses\ffmpeg\COPYING.GPLv3' "licenses\$part\COPYING.GPLv3" }
    foreach ($text in 'README.md', 'versions.json') { Add-File "$rust\.vendor\libvips-windows\licenses\$text" "licenses\libvips\$text" }
    if (-not (Test-Path "$rust\.vendor\libavif-windows\licenses\NOTICE.txt")) { throw 'libavif has no licences: run tools/fetch-windows.ps1 libavif' }
    Copy-Item -Recurse "$rust\.vendor\libavif-windows\licenses" "$stage\licenses\libavif"
    "$stage, $([int]((Get-ChildItem -Recurse -File $stage | Measure-Object Length -Sum).Sum / 1MB)) MB"
    if ($StageOnly) { return }

    '3. Setup.exe'
    $tool = Join-Path $build ".vpk\$($vpk.Version)"
    if (-not (Test-Path "$tool\vpk.exe")) {
        $packed = Join-Path $downloads "vpk.$($vpk.Version).nupkg"
        Invoke-Tool "$env:SystemRoot\System32\curl.exe" @('-fsSL', '--retry', '2', '-o', $packed, $vpk.Url)
        $got = (Get-FileHash -Algorithm SHA256 $packed).Hash.ToLowerInvariant()
        if ($got -ne $vpk.Sha256) { Remove-Item $packed; throw "vpk has SHA-256 $got, not the pinned $($vpk.Sha256)" }
        # From that file alone, and into this folder.
        $config = Join-Path $downloads 'nuget.config'
        "<configuration><packageSources><clear /><add key=`"pinned`" value=`"$downloads`" /></packageSources></configuration>" | Set-Content $config
        Invoke-Tool 'dotnet' @('tool', 'install', 'vpk', '--version', $vpk.Version, '--tool-path', $tool, '--configfile', $config)
    }
    $out = "$stage-setup"
    Invoke-Tool "$tool\vpk.exe" @(
        '--skip-updates', 'pack', '--packId', $PackId, '--packVersion', $Version, '--packTitle', $PackId, '--packAuthors', 'Traydr'
        # Without it vpk marks the package x86.
        '--runtime', 'win-x64', '--packDir', $stage, '--mainExe', 'oriel.exe', '--icon', (Join-Path $rust 'assets\oriel-icon.ico')
        '--noPortable', '--outputDir', $out
    )
    $setup = Join-Path $build "$PackId-$Version-win-x64-Setup.exe"
    Move-Item -Force (Join-Path $out "$PackId-win-Setup.exe") $setup
    Remove-Item -Recurse -Force $out
    "$setup, $([int]((Get-Item $setup).Length / 1MB)) MB, SHA-256 $((Get-FileHash $setup).Hash.ToLowerInvariant())"
} finally {
    Pop-Location
}
