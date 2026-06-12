# Loads the MSVC build environment from vcvars64.bat, then runs a cargo command
# in src-tauri. Usage: powershell -File build-backend.ps1 "build"  (or "build --release", "check", etc.)
param([string]$CargoArgs = "build")

$ErrorActionPreference = "Stop"
$vcvars = "C:\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if (-not (Test-Path $vcvars)) { throw "vcvars64.bat not found at $vcvars" }

# Capture the environment that vcvars64 sets, and import it into this session.
$tmp = [System.IO.Path]::GetTempFileName()
cmd /c "`"$vcvars`" >nul 2>&1 && set" | Out-File -FilePath $tmp -Encoding ascii
Get-Content $tmp | ForEach-Object {
    if ($_ -match '^([^=]+)=(.*)$') {
        Set-Item -Path ("Env:" + $matches[1]) -Value $matches[2]
    }
}
Remove-Item $tmp -ErrorAction SilentlyContinue

# Ensure cargo is on PATH.
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"

Set-Location (Join-Path $PSScriptRoot "src-tauri")
Write-Host "Running: cargo $CargoArgs"
$log = Join-Path $PSScriptRoot "cargo-output.log"
$proc = Start-Process -FilePath "cargo" -ArgumentList $CargoArgs -NoNewWindow -Wait -PassThru `
    -RedirectStandardOutput "$log.out" -RedirectStandardError "$log.err"
Get-Content "$log.out","$log.err" -ErrorAction SilentlyContinue | Set-Content $log
Write-Host "EXITCODE: $($proc.ExitCode)"
exit $proc.ExitCode
