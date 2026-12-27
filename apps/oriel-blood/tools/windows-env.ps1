# Points this shell's INCLUDE and LIB at an older Windows SDK, which the window packages need.
#
# Blood 0.0.25 refuses `ui.desktop` when its C code is read with SDK 10.0.26100: that SDK's wchar.h
# includes intrin.h, where clang's own copy has `__asm__`, and Blood allows no inline assembly in a
# fetched package. SDK 10.0.22621 does not include it. Dot-source this, then build or test:
#
#     . ./tools/windows-env.ps1
#     blood build oriel.app.main -o build/oriel.exe
param([string]$Sdk = '10.0.22621.0')
$ErrorActionPreference = 'Stop'

$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$studio = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $studio) { throw 'Visual Studio with the C++ tools is not installed.' }
$toolsVersion = (Get-Content (Join-Path $studio 'VC\Auxiliary\Build\Microsoft.VCToolsVersion.default.txt')).Trim()
$tools = Join-Path $studio "VC\Tools\MSVC\$toolsVersion"
$kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10'
if (-not (Test-Path "$kits\Include\$Sdk\um\windows.h")) {
    throw "Windows SDK $Sdk is not installed. Add it in the Visual Studio Installer."
}

$env:INCLUDE = (@("$tools\include") + ('ucrt', 'shared', 'um', 'winrt' | ForEach-Object { "$kits\Include\$Sdk\$_" })) -join ';'
$env:LIB = "$tools\lib\x64;$kits\Lib\$Sdk\ucrt\x64;$kits\Lib\$Sdk\um\x64"
"Using Windows SDK $Sdk and MSVC $toolsVersion"
