# Stops and removes the service and its firewall rules. The company data stays in the data folder.
$ErrorActionPreference = 'Stop'
Stop-Service LedgerNext -ErrorAction SilentlyContinue
sc.exe delete LedgerNext | Out-Null
Get-NetFirewallRule -Group 'Ledger Next' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
'Removed. The data folder was not touched.'
