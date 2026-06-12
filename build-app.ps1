# Full Tauri build (frontend + Rust + Windows installer) inside the MSVC env.
# Usage: powershell -File build-app.ps1            -> release build + bundle
#        powershell -File build-app.ps1 -NoBundle  -> compile only, no installer
param([switch]$NoBundle, [switch]$Debug)

$ErrorActionPreference = "Stop"
$vcvars = "C:\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if (-not (Test-Path $vcvars)) { throw "vcvars64.bat not found at $vcvars" }

# Import the MSVC environment (LIB/INCLUDE/PATH for link.exe + SDK).
$tmp = [System.IO.Path]::GetTempFileName()
cmd /c "`"$vcvars`" >nul 2>&1 && set" | Out-File -FilePath $tmp -Encoding ascii
Get-Content $tmp | ForEach-Object {
    if ($_ -match '^([^=]+)=(.*)$') { Set-Item -Path ("Env:" + $matches[1]) -Value $matches[2] }
}
Remove-Item $tmp -ErrorAction SilentlyContinue
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"

Set-Location $PSScriptRoot

$tauriArgs = @("run", "tauri", "build")
if ($NoBundle) { $tauriArgs += @("--no-bundle") }
if ($Debug)    { $tauriArgs += @("--debug") }

Write-Host "Running: npm $($tauriArgs -join ' ')"
$log = Join-Path $PSScriptRoot "tauri-build.log"
$proc = Start-Process -FilePath "npm" -ArgumentList $tauriArgs -NoNewWindow -Wait -PassThru `
    -RedirectStandardOutput "$log.out" -RedirectStandardError "$log.err"
Get-Content "$log.out","$log.err" -ErrorAction SilentlyContinue | Set-Content $log
Write-Host "EXITCODE: $($proc.ExitCode)"
exit $proc.ExitCode
