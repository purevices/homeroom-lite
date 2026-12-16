param([string]$OutputFolder = 'Homeroom Lite')
# Builds Homeroom Lite: one Homeroom.exe with the dashboard inside it.
# Needs Node (for the dashboard) and Rust with the MSVC toolchain. WebView2 comes with Windows.
$ErrorActionPreference = 'Stop'
$frontend = Join-Path $PSScriptRoot 'Homeroom'
$hostCrate = Join-Path $PSScriptRoot 'host'
$output = Join-Path $PSScriptRoot "dist/$OutputFolder"

Push-Location -LiteralPath $frontend
try {
    & node './node_modules/vite/bin/vite.js' build --config vite.desktop.config.ts
    if ($LASTEXITCODE -ne 0) { throw 'Homeroom dashboard build failed.' }
} finally {
    Pop-Location
}

Push-Location -LiteralPath $hostCrate
try {
    # The dashboard is embedded at compile time; touching build.rs makes cargo pick up new files.
    (Get-Item 'build.rs').LastWriteTime = Get-Date
    & cargo build --release
    if ($LASTEXITCODE -ne 0) { throw 'Rust host build failed.' }
} finally {
    Pop-Location
}

New-Item -ItemType Directory -Path $output -Force | Out-Null
$exe = Join-Path $output 'Homeroom.exe'
Copy-Item -LiteralPath (Join-Path $hostCrate 'target/release/Homeroom.exe') -Destination $exe -Force

$seed = Join-Path $PSScriptRoot 'dist/meeting-links.local.json'
$localSeed = Join-Path $output 'meeting-links.local.json'
if ((Test-Path -LiteralPath $seed) -and !(Test-Path -LiteralPath $localSeed)) {
    Copy-Item -LiteralPath $seed -Destination $localSeed
}

$result = Join-Path ([IO.Path]::GetTempPath()) "homeroom-lite-selftest-$PID.txt"
$test = Start-Process -FilePath $exe -ArgumentList '--self-test', "`"$result`"" -Wait -PassThru
if ($test.ExitCode -ne 0) { throw "Self-test failed: $(Get-Content -LiteralPath $result -Raw)" }
Remove-Item -LiteralPath $result -ErrorAction SilentlyContinue
Write-Host "Built $exe ($([math]::Round((Get-Item $exe).Length / 1MB, 1)) MB); self-test passed."
