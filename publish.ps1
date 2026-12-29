# Makes a folder that runs on any 64-bit Windows 10/11 or Server 2016+, with nothing to install first.
param([string]$Out = (Join-Path $PSScriptRoot 'dist\LedgerNext'))
$ErrorActionPreference = 'Stop'
$local = Join-Path $PSScriptRoot '..\tools\dotnet\dotnet.exe'; $dotnet = if (Test-Path $local) { (Resolve-Path $local).Path } else { 'dotnet' }
if (Test-Path (Join-Path $Out 'data')) { throw "$Out holds company data. Publish to another folder and copy the program files over it." }
foreach ($p in 'Server', 'Desktop') {
    & $dotnet publish (Join-Path $PSScriptRoot "src\LedgerNext.$p") -c Release -r win-x64 --self-contained -p:DebugType=none -o $Out -v q --nologo
    if ($LASTEXITCODE) { throw "publish of $p failed" }
}
Copy-Item (Join-Path $PSScriptRoot 'deploy\*') $Out -Recurse -Force
"Ready: $Out ({0:N0} MB)" -f ((Get-ChildItem $Out -Recurse | Measure-Object Length -Sum).Sum / 1MB)
