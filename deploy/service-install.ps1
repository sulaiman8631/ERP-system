# Runs Ledger Next as a Windows service: it starts with the computer, before anyone signs in.
# Right-click PowerShell > Run as administrator, then:  .\service-install.ps1
#   -Port 4680        the port of the program      -TabletPort 5072   the port of the salespeople's tablets
#   -LocalOnly        only this computer, or IIS in front of it on this computer
param([int]$Port = 4680, [int]$TabletPort = 5072, [switch]$LocalOnly)
$ErrorActionPreference = 'Stop'
$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Open PowerShell as administrator first.' }
if (Get-Service LedgerNext -ErrorAction SilentlyContinue) { throw 'The service is already installed. Run service-remove.ps1 first.' }
foreach ($p in $Port, $TabletPort) { if (Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue) { throw "Port $p is used by another program. Close it, or choose another port." } }
$exe = Join-Path $PSScriptRoot 'LedgerNext.Server.exe'
$run = "`"$exe`" --port $Port --tablet-port $TabletPort" + $(if (-not $LocalOnly) { ' --lan' })
# A limited account of its own: it can write only to this folder.
New-Service -Name LedgerNext -DisplayName 'Ledger Next' -Description 'Accounting and stock' -BinaryPathName $run -StartupType Automatic | Out-Null
sc.exe config LedgerNext obj= 'NT SERVICE\LedgerNext' | Out-Null
sc.exe failure LedgerNext reset= 86400 actions= restart/5000/restart/30000/restart/60000 | Out-Null
icacls $PSScriptRoot /grant 'NT SERVICE\LedgerNext:(OI)(CI)M' /T /Q | Out-Null
if (-not $LocalOnly) {
    New-NetFirewallRule -DisplayName 'Ledger Next' -Group 'Ledger Next' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port, $TabletPort -Program $exe -Profile Private, Domain | Out-Null
    New-NetFirewallRule -DisplayName 'Ledger Next tablets (search)' -Group 'Ledger Next' -Direction Inbound -Action Allow -Protocol UDP -LocalPort 5073 -Program $exe -Profile Private, Domain | Out-Null
}
Start-Service LedgerNext; Start-Sleep 2; Get-Service LedgerNext
"Open http://localhost:$Port on this computer."
if (-not $LocalOnly) { "Other computers: http://$($env:COMPUTERNAME.ToLower()):$Port" }
