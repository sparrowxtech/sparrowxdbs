param(
  [Parameter(Position = 0)]
  [ValidateSet("status", "list", "enable", "disable", "retire")]
  [string]$Action = "status",

  [Parameter(Position = 1)]
  [string]$Service = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$ConfigPath = if ($env:SPARROWX_SWITCH_CONFIG) { $env:SPARROWX_SWITCH_CONFIG } else { Join-Path $RepoRoot "services.config.json" }

if (-not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
  throw "services.config.json not found at: $ConfigPath"
}

$Utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$raw = [System.IO.File]::ReadAllText($ConfigPath, $Utf8NoBom)
$cfg = $raw | ConvertFrom-Json

if ($Action -in @("status", "list")) {
  Write-Output "SparrowX Service Switchboard ($ConfigPath)"
  Write-Output ("  {0,-14} {1,-10} {2}" -f "SERVICE", "STATUS", "DOMAIN")
  Write-Output ("  {0,-14} {1,-10} {2}" -f "--------------", "----------", "----------------------")
  foreach ($prop in $cfg.services.PSObject.Properties) {
    $name = $prop.Name
    $status = $prop.Value.status
    $domain = $prop.Value.domain
    Write-Output ("  {0,-14} {1,-10} {2}" -f $name, $status, $domain)
  }
  exit 0
}

if ([string]::IsNullOrWhiteSpace($Service)) {
  throw "Usage: .\scripts\service-switch.ps1 $Action <service>"
}

$targetProp = $cfg.services.PSObject.Properties[$Service]
if ($null -eq $targetProp) {
  $available = ($cfg.services.PSObject.Properties.Name | Sort-Object) -join ", "
  throw "Unknown service '$Service'. Available: $available"
}

$newStatus = switch ($Action) {
  "enable"  { "enabled" }
  "disable" { "disabled" }
  "retire"  { "retired" }
}

$targetProp.Value.status = $newStatus
$jsonOut = ($cfg | ConvertTo-Json -Depth 10) + "`n"
$jsonOut = $jsonOut -replace "`r`n", "`n"
[System.IO.File]::WriteAllText($ConfigPath, $jsonOut, $Utf8NoBom)

Write-Output "Updated '$Service' -> '$newStatus' in $ConfigPath"
Write-Output "Note: Rebuild & deploy on VPS ('sudo bash update.sh --non-interactive') to apply."
