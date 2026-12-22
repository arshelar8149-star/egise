[CmdletBinding()]
param(
    [switch]$Stop,
    [switch]$Restart,
    [switch]$Status
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Resolve project root deterministically from this script's location.
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir
$BackendDir = Join-Path $RepoRoot "backend"
$FrontendDir = Join-Path $RepoRoot "frontend"
$BackendEnvPath = Join-Path $BackendDir ".env"
$FrontendEnvPath = Join-Path $FrontendDir ".env"
$LogsDir = Join-Path $RepoRoot ".logs"
$PidFilePath = Join-Path $LogsDir "aegis-local.pids.json"
$BackendStdoutLog = Join-Path $LogsDir "aegis-backend.out.log"
$BackendStderrLog = Join-Path $LogsDir "aegis-backend.err.log"
$FrontendStdoutLog = Join-Path $LogsDir "aegis-frontend.out.log"
$FrontendStderrLog = Join-Path $LogsDir "aegis-frontend.err.log"
$FrontendPort = 5173
$FrontendOrigin = "http://localhost:$FrontendPort"

function Read-DotEnvValue {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string]$Key
    )
    if (-not (Test-Path $FilePath)) {
        return $null
    }
    $lines = Get-Content -Path $FilePath -ErrorAction Stop
    foreach ($line in $lines) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith("#")) {
            continue
        }
        $eqIndex = $trimmed.IndexOf("=")
        if ($eqIndex -lt 1) {
            continue
        }
        $k = $trimmed.Substring(0, $eqIndex).Trim()
        if ($k -eq $Key) {
            $v = $trimmed.Substring($eqIndex + 1).Trim()
            if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
                $v = $v.Substring(1, $v.Length - 2)
            }
            return $v
        }
    }
    return $null
}

function Get-ListeningPortInfo {
    param([Parameter(Mandatory = $true)][int]$Port)
    $connections = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
    if ($connections.Count -eq 0) {
        return $null
    }
    $owningPid = [int]($connections[0].OwningProcess)
    $proc = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $owningPid" -ErrorAction SilentlyContinue
    return [pscustomobject]@{
        Port        = $Port
        Pid         = $owningPid
        Name        = if ($proc) { [string]$proc.Name } else { "unknown" }
        CommandLine = if ($proc) { [string]$proc.CommandLine } else { "" }
        ParentPid   = if ($proc) { [int]$proc.ParentProcessId } else { 0 }
    }
}

function Test-IsAegisProcess {
    param(
        [Parameter(Mandatory = $true)]$ProcInfo,
        [Parameter(Mandatory = $true)][string]$Role
    )
    if (-not $ProcInfo) {
        return $false
    }
    $cmd = [string]$ProcInfo.CommandLine
    $repoLower = $RepoRoot.ToLowerInvariant()
    $cmdLower = $cmd.ToLowerInvariant()

    if ($cmdLower -like "*tingre-overseas*") {
        return $false
    }

    if ($cmdLower -like "*$repoLower*") {
        return $true
    }

    # Handle child processes spawned by tsx/vite where only relative script paths appear in argv
    if ($Role -eq "backend" -and ($cmdLower -match "src[\\/]+server\.ts" -or $cmdLower -match "dist[\\/]+server\.js")) {
        return $true
    }
    if ($Role -eq "frontend" -and $cmdLower -match "vite([\\/]+bin[\\/]+vite\.js|\.js)") {
        if ($ProcInfo.ParentPid -gt 0) {
            $parent = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $($ProcInfo.ParentPid)" -ErrorAction SilentlyContinue
            if ($parent -and ([string]$parent.CommandLine).ToLowerInvariant() -like "*$repoLower*") {
                return $true
            }
        }
    }

    return $false
}

function Test-BackendHealth {
    param([Parameter(Mandatory = $true)][int]$Port)
    try {
        $resp = Invoke-WebRequest -Uri "http://localhost:$Port/health" -UseBasicParsing -TimeoutSec 5
        if ($resp.StatusCode -ne 200) {
            return [pscustomobject]@{ Ok = $false; Reason = "HTTP $($resp.StatusCode)"; Body = $resp.Content }
        }
        $json = $resp.Content | ConvertFrom-Json
        if ($json.service -ne "backend" -or $json.status -ne "ok") {
            return [pscustomobject]@{ Ok = $false; Reason = "Unexpected health payload: $($resp.Content)"; Body = $resp.Content }
        }
        $dbConnected = ($json.PSObject.Properties.Name -contains "database") -and ($json.database -eq "connected")
        if (-not $dbConnected) {
            return [pscustomobject]@{ Ok = $false; Reason = "MongoDB not connected in /health payload: $($resp.Content)"; Body = $resp.Content }
        }
        return [pscustomobject]@{ Ok = $true; Reason = "ok"; Body = $resp.Content }
    } catch {
        return [pscustomobject]@{ Ok = $false; Reason = $_.Exception.Message; Body = "" }
    }
}

function Test-FrontendReady {
    param(
        [Parameter(Mandatory = $true)][int]$Port,
        [Parameter(Mandatory = $true)][string]$ExpectedApiUrl
    )
    try {
        $resp = Invoke-WebRequest -Uri "http://localhost:$Port/" -UseBasicParsing -TimeoutSec 5
        if ($resp.StatusCode -ne 200 -or $resp.Content -notmatch 'id="root"') {
            return [pscustomobject]@{ Ok = $false; Reason = "Frontend returned HTTP $($resp.StatusCode) without #root" }
        }
        $utilsResp = Invoke-WebRequest -Uri "http://localhost:$Port/src/lib/utils.ts" -UseBasicParsing -TimeoutSec 5
        if ($utilsResp.StatusCode -ne 200) {
            return [pscustomobject]@{ Ok = $false; Reason = "Could not inspect Vite client config (/src/lib/utils.ts returned HTTP $($utilsResp.StatusCode))" }
        }
        if ($utilsResp.Content -notlike "*$ExpectedApiUrl*") {
            return [pscustomobject]@{ Ok = $false; Reason = "Vite is NOT serving expected API URL '$ExpectedApiUrl'." }
        }
        return [pscustomobject]@{ Ok = $true; Reason = "ok" }
    } catch {
        return [pscustomobject]@{ Ok = $false; Reason = $_.Exception.Message }
    }
}

function Test-CorsAndAuth {
    param(
        [Parameter(Mandatory = $true)][int]$BackendPort,
        [Parameter(Mandatory = $true)][string]$Origin
    )
    $result = [pscustomobject]@{
        CorsOk  = $false
        CorsMsg = ""
        AuthOk  = $false
        AuthMsg = ""
    }

    # 1. CORS preflight check for /api/auth/login
    try {
        $preflight = Invoke-WebRequest -Uri "http://localhost:$BackendPort/api/auth/login" -Method Options -Headers @{
            Origin                          = $Origin
            "Access-Control-Request-Method" = "POST"
            "Access-Control-Request-Headers" = "content-type"
        } -UseBasicParsing -TimeoutSec 10
        $acao = [string]$preflight.Headers["Access-Control-Allow-Origin"]
        if (($preflight.StatusCode -eq 204 -or $preflight.StatusCode -eq 200) -and $acao -eq $Origin) {
            $result.CorsOk = $true
            $result.CorsMsg = "HTTP $($preflight.StatusCode), ACAO=$acao"
        } else {
            $result.CorsMsg = "HTTP $($preflight.StatusCode), ACAO='$acao' (expected '$Origin')"
        }
    } catch {
        $result.CorsMsg = $_.Exception.Message
    }

    # 2. Non-mutating auth route + MongoDB users query check (expects HTTP 401)
    try {
        $body = @{
            email    = "nonexistent-startup-check@example.invalid"
            password = "nonexistent-startup-check-password"
        } | ConvertTo-Json
        $null = Invoke-WebRequest -Uri "http://localhost:$BackendPort/api/auth/login" -Method Post -ContentType "application/json" -Headers @{
            Origin = $Origin
        } -Body $body -UseBasicParsing -TimeoutSec 10
        $result.AuthMsg = "Unexpected HTTP 2xx for invalid credentials"
    } catch {
        $webResp = $_.Exception.Response
        if ($webResp) {
            $statusCode = [int]$webResp.StatusCode
            $acao = [string]$webResp.Headers["Access-Control-Allow-Origin"]
            $respBody = ""
            if ($_.ErrorDetails -and $_.ErrorDetails.Message) {
                $respBody = [string]$_.ErrorDetails.Message
            } else {
                $stream = $webResp.GetResponseStream()
                if ($stream) {
                    if ($stream.CanSeek) { $stream.Position = 0 }
                    $reader = New-Object System.IO.StreamReader($stream)
                    $respBody = $reader.ReadToEnd()
                    $reader.Close()
                }
            }
            if ($statusCode -eq 401 -and $respBody -match "Invalid email or password" -and $acao -eq $Origin) {
                $result.AuthOk = $true
                $result.AuthMsg = "HTTP 401 verified (MongoDB auth query + CORS intact)"
            } else {
                $result.AuthMsg = "HTTP $statusCode, ACAO='$acao', body=$respBody"
            }
        } else {
            $result.AuthMsg = $_.Exception.Message
        }
    }

    return $result
}

function Show-LogTail {
    param(
        [Parameter(Mandatory = $true)][string]$Label,
        [Parameter(Mandatory = $true)][string]$StdoutPath,
        [Parameter(Mandatory = $true)][string]$StderrPath
    )
    Write-Host "--- $Label stdout (last 25 lines) ---" -ForegroundColor Yellow
    if (Test-Path $StdoutPath) {
        Get-Content -Path $StdoutPath -Tail 25 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host $_ }
    } else {
        Write-Host "(no stdout log yet)"
    }
    Write-Host "--- $Label stderr (last 25 lines) ---" -ForegroundColor Yellow
    if (Test-Path $StderrPath) {
        Get-Content -Path $StderrPath -Tail 25 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host $_ }
    } else {
        Write-Host "(no stderr log yet)"
    }
}

function Stop-AegisProcessSafe {
    param(
        [Parameter(Mandatory = $true)][int]$ProcessId,
        [Parameter(Mandatory = $true)][string]$Role
    )
    $proc = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
    if (-not $proc) {
        return $false
    }
    $cmdLower = ([string]$proc.CommandLine).ToLowerInvariant()
    if ($cmdLower -like "*tingre-overseas*") {
        Write-Host "SKIP: Refusing to stop PID $ProcessId because it belongs to Tingre Overseas." -ForegroundColor Yellow
        return $false
    }
    $repoLower = $RepoRoot.ToLowerInvariant()
    $matchesRole = ($cmdLower -like "*$repoLower*") -or
        ($Role -eq "backend" -and ($cmdLower -match "src[\\/]+server\.ts" -or $cmdLower -match "dist[\\/]+server\.js")) -or
        ($Role -eq "frontend" -and $cmdLower -match "vite")
    if (-not $matchesRole) {
        Write-Host "SKIP: Refusing to stop PID $ProcessId (not verified as AEGIS $Role)." -ForegroundColor Yellow
        return $false
    }

    # Stop any child node/tsx processes spawned by this PID first, then PID itself.
    $children = @(Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId = $ProcessId" -ErrorAction SilentlyContinue)
    foreach ($child in $children) {
        $childCmd = ([string]$child.CommandLine).ToLowerInvariant()
        if ($childCmd -notlike "*tingre-overseas*") {
            Stop-Process -Id ([int]$child.ProcessId) -Force -ErrorAction SilentlyContinue
        }
    }
    Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
    Write-Host "Stopped AEGIS $Role PID $ProcessId." -ForegroundColor Cyan
    return $true
}

function Stop-AegisLocal {
    param([Parameter(Mandatory = $true)][int]$BackendPort)

    $stoppedAny = $false
    if (Test-Path $PidFilePath) {
        try {
            $saved = Get-Content -Path $PidFilePath -Raw | ConvertFrom-Json
            if ($saved.backendPid) {
                if (Stop-AegisProcessSafe -ProcessId ([int]$saved.backendPid) -Role "backend") { $stoppedAny = $true }
            }
            if ($saved.frontendPid) {
                if (Stop-AegisProcessSafe -ProcessId ([int]$saved.frontendPid) -Role "frontend") { $stoppedAny = $true }
            }
        } catch {
            Write-Host "Warning: Could not parse PID file ($PidFilePath): $($_.Exception.Message)" -ForegroundColor Yellow
        }
        Remove-Item -Path $PidFilePath -Force -ErrorAction SilentlyContinue
    }

    # Also stop any verified AEGIS listener directly bound to BackendPort or FrontendPort
    foreach ($entry in @(
        @{ Port = $BackendPort; Role = "backend" },
        @{ Port = $FrontendPort; Role = "frontend" }
    )) {
        $info = Get-ListeningPortInfo -Port $entry.Port
        if ($info) {
            if (Test-IsAegisProcess -ProcInfo $info -Role $entry.Role) {
                if (Stop-AegisProcessSafe -ProcessId $info.Pid -Role $entry.Role) { $stoppedAny = $true }
            } else {
                Write-Host "LEAVE UNTOUCHED: Port $($entry.Port) is owned by PID $($info.Pid) ($($info.CommandLine)) - not AEGIS." -ForegroundColor Yellow
            }
        }
    }

    # Wait briefly for ports to release cleanly
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $deadline) {
        $beBusy = Get-ListeningPortInfo -Port $BackendPort
        $feBusy = Get-ListeningPortInfo -Port $FrontendPort
        $beStillAegis = $beBusy -and (Test-IsAegisProcess -ProcInfo $beBusy -Role "backend")
        $feStillAegis = $feBusy -and (Test-IsAegisProcess -ProcInfo $feBusy -Role "frontend")
        if (-not $beStillAegis -and -not $feStillAegis) {
            break
        }
        Start-Sleep -Milliseconds 300
    }

    if (-not $stoppedAny) {
        Write-Host "No running AEGIS local processes were found to stop."
    }
}

# --- Validate persistent environment configuration (never silently switch ports) ---
if (-not (Test-Path $BackendEnvPath)) {
    Write-Error "Missing $BackendEnvPath. Create it with BACKEND_PORT, MONGODB_URI, JWT_SECRET, and DRUG_CLASSIFICATIONS_COLLECTION=drugclassifications."
    exit 1
}
if (-not (Test-Path $FrontendEnvPath)) {
    Write-Error "Missing $FrontendEnvPath. Create it with VITE_API_BASE_URL=http://localhost:4010."
    exit 1
}

$rawBackendPort = Read-DotEnvValue -FilePath $BackendEnvPath -Key "BACKEND_PORT"
$backendPort = 0
if (-not $rawBackendPort -or -not [int]::TryParse($rawBackendPort, [ref]$backendPort) -or $backendPort -lt 1024 -or $backendPort -gt 65535) {
    Write-Error "Invalid or missing BACKEND_PORT='$rawBackendPort' in $BackendEnvPath. Refusing to silently switch ports."
    exit 1
}

$expectedApiUrl = (Read-DotEnvValue -FilePath $FrontendEnvPath -Key "VITE_API_BASE_URL")
if (-not $expectedApiUrl) {
    Write-Error "Missing VITE_API_BASE_URL in $FrontendEnvPath. Refusing to fall back silently."
    exit 1
}
$expectedApiUrl = $expectedApiUrl.TrimEnd("/")

$allowedLocalApiUrls = @(
    "http://localhost:$backendPort",
    "http://127.0.0.1:$backendPort"
)
if ($allowedLocalApiUrls -notcontains $expectedApiUrl) {
    Write-Error "Configuration mismatch: frontend/.env has VITE_API_BASE_URL='$expectedApiUrl', but backend/.env has BACKEND_PORT=$backendPort. Expected one of: $($allowedLocalApiUrls -join ', ')."
    exit 1
}

$mongoUriPresent = [bool](Read-DotEnvValue -FilePath $BackendEnvPath -Key "MONGODB_URI")
if (-not $mongoUriPresent) {
    Write-Error "MONGODB_URI is missing in $BackendEnvPath."
    exit 1
}
$jwtSecret = Read-DotEnvValue -FilePath $BackendEnvPath -Key "JWT_SECRET"
if (-not $jwtSecret -or $jwtSecret.Length -lt 32) {
    Write-Error "JWT_SECRET is missing or shorter than 32 characters in $BackendEnvPath."
    exit 1
}
$clsColl = Read-DotEnvValue -FilePath $BackendEnvPath -Key "DRUG_CLASSIFICATIONS_COLLECTION"
if ($clsColl -ne "drugclassifications") {
    Write-Host "WARNING: DRUG_CLASSIFICATIONS_COLLECTION is '$clsColl' (expected 'drugclassifications' for production catalog)." -ForegroundColor Yellow
}

if ($backendPort -eq 3000 -or $backendPort -eq 3001) {
    Write-Host "WARNING: BACKEND_PORT=$backendPort overlaps standard Next.js / Tingre Overseas ports (3000/3001). Recommended dedicated port: 4010." -ForegroundColor Yellow
}

# --- Handle -Stop / -Restart ---
if ($Stop) {
    Stop-AegisLocal -BackendPort $backendPort
    exit 0
}

if ($Restart) {
    Stop-AegisLocal -BackendPort $backendPort
}

# --- Handle -Status ---
if ($Status) {
    $beInfo = Get-ListeningPortInfo -Port $backendPort
    $feInfo = Get-ListeningPortInfo -Port $FrontendPort
    $beHealth = Test-BackendHealth -Port $backendPort
    $feReady = Test-FrontendReady -Port $FrontendPort -ExpectedApiUrl $expectedApiUrl
    $e2e = Test-CorsAndAuth -BackendPort $backendPort -Origin $FrontendOrigin

    Write-Host "=== AEGIS Local Environment Status ==="
    Write-Host "Configured Backend URL : http://localhost:$backendPort (DRUG_CLASSIFICATIONS_COLLECTION=$clsColl)"
    Write-Host "Configured Frontend URL: $FrontendOrigin (VITE_API_BASE_URL=$expectedApiUrl)"
    Write-Host "Backend Port $backendPort   : $(if ($beInfo) { "PID $($beInfo.Pid) [AEGIS=$(Test-IsAegisProcess -ProcInfo $beInfo -Role 'backend')]" } else { 'STOPPED' })"
    Write-Host "Backend Health + DB    : $(if ($beHealth.Ok) { 'PASS (' + $beHealth.Body + ')' } else { 'FAIL (' + $beHealth.Reason + ')' })"
    Write-Host "Frontend Port $FrontendPort : $(if ($feInfo) { "PID $($feInfo.Pid) [AEGIS=$(Test-IsAegisProcess -ProcInfo $feInfo -Role 'frontend')]" } else { 'STOPPED' })"
    Write-Host "Frontend + Vite Config : $(if ($feReady.Ok) { 'PASS' } else { 'FAIL (' + $feReady.Reason + ')' })"
    Write-Host "CORS Preflight         : $(if ($e2e.CorsOk) { 'PASS (' + $e2e.CorsMsg + ')' } else { 'FAIL (' + $e2e.CorsMsg + ')' })"
    Write-Host "Auth Route + MongoDB   : $(if ($e2e.AuthOk) { 'PASS (' + $e2e.AuthMsg + ')' } else { 'FAIL (' + $e2e.AuthMsg + ')' })"
    foreach ($tp in @(3000, 3001)) {
        $tInfo = Get-ListeningPortInfo -Port $tp
        if ($tInfo) {
            Write-Host "Other Port $tp (untouched): PID $($tInfo.Pid) ($($tInfo.Name))"
        }
    }
    if ($beHealth.Ok -and $feReady.Ok -and $e2e.CorsOk -and $e2e.AuthOk) {
        exit 0
    }
    exit 1
}

# --- Preflight binaries and dependencies ---
$nodeExe = (Get-Command node.exe -ErrorAction Stop).Source
$tsxCli = Join-Path $BackendDir "node_modules\tsx\dist\cli.mjs"
$viteBin = Join-Path $FrontendDir "node_modules\vite\bin\vite.js"

if (-not (Test-Path $tsxCli)) {
    Write-Error "Backend dependency missing: $tsxCli. Run 'npm install' in backend/."
    exit 1
}
if (-not (Test-Path $viteBin)) {
    Write-Error "Frontend dependency missing: $viteBin. Run 'npm install' in frontend/."
    exit 1
}

New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null

# --- Step 1: Ensure Backend is running on configured port (never duplicate, never steal conflicting ports) ---
$backendProc = $null
$backendPid = $null
$existingBe = Get-ListeningPortInfo -Port $backendPort

if ($existingBe) {
    $beIsAegis = Test-IsAegisProcess -ProcInfo $existingBe -Role "backend"
    $beHealth = Test-BackendHealth -Port $backendPort
    if ($beIsAegis -and $beHealth.Ok) {
        Write-Host "Reusing already-running AEGIS backend on port $backendPort (PID $($existingBe.Pid))." -ForegroundColor Green
        $backendPid = $existingBe.Pid
    } elseif ($beIsAegis) {
        Write-Error "AEGIS backend PID $($existingBe.Pid) is listening on port $backendPort, but health/MongoDB check FAILED: $($beHealth.Reason). Run with -Restart to restart it cleanly."
        exit 1
    } else {
        Write-Error "PORT CONFLICT: Port $backendPort is already occupied by a non-AEGIS process (PID $($existingBe.Pid), $($existingBe.CommandLine)). Refusing to stop it or silently switch ports."
        exit 1
    }
} else {
    Write-Host "Starting AEGIS backend on port $backendPort..." -ForegroundColor Cyan
    Remove-Item -Path $BackendStdoutLog, $BackendStderrLog -Force -ErrorAction SilentlyContinue
    $backendProc = Start-Process -FilePath $nodeExe `
        -ArgumentList @("`"$tsxCli`"", "src/server.ts") `
        -WorkingDirectory $BackendDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $BackendStdoutLog `
        -RedirectStandardError $BackendStderrLog `
        -PassThru
    $backendPid = $backendProc.Id

    $beDeadline = (Get-Date).AddSeconds(45)
    $beHealthy = $false
    $lastBeReason = "Waiting for startup..."
    while ((Get-Date) -lt $beDeadline) {
        if ($backendProc.HasExited) {
            Write-Host "ERROR: AEGIS backend terminated unexpectedly during startup (exit code $($backendProc.ExitCode))." -ForegroundColor Red
            Show-LogTail -Label "Backend" -StdoutPath $BackendStdoutLog -StderrPath $BackendStderrLog
            exit 1
        }
        $check = Test-BackendHealth -Port $backendPort
        if ($check.Ok) {
            $beHealthy = $true
            Write-Host "Backend healthy + MongoDB connected on port $backendPort (PID $backendPid)." -ForegroundColor Green
            break
        }
        $lastBeReason = $check.Reason
        Start-Sleep -Milliseconds 500
    }

    if (-not $beHealthy) {
        Write-Host "ERROR: AEGIS backend failed health/MongoDB check within 45s: $lastBeReason" -ForegroundColor Red
        Show-LogTail -Label "Backend" -StdoutPath $BackendStdoutLog -StderrPath $BackendStderrLog
        Stop-AegisProcessSafe -ProcessId $backendPid -Role "backend" | Out-Null
        exit 1
    }
}

# --- Step 2: Ensure Frontend is running on port 5173 (strictPort, never duplicate, never steal conflicting ports) ---
$frontendProc = $null
$frontendPid = $null
$existingFe = Get-ListeningPortInfo -Port $FrontendPort

if ($existingFe) {
    $feIsAegis = Test-IsAegisProcess -ProcInfo $existingFe -Role "frontend"
    $feReady = Test-FrontendReady -Port $FrontendPort -ExpectedApiUrl $expectedApiUrl
    if ($feIsAegis -and $feReady.Ok) {
        Write-Host "Reusing already-running AEGIS frontend on port $FrontendPort (PID $($existingFe.Pid))." -ForegroundColor Green
        $frontendPid = $existingFe.Pid
    } elseif ($feIsAegis) {
        Write-Error "AEGIS frontend PID $($existingFe.Pid) is listening on port $FrontendPort, but validation FAILED: $($feReady.Reason). Run with -Restart to reload the current .env."
        exit 1
    } else {
        Write-Error "PORT CONFLICT: Port $FrontendPort is already occupied by a non-AEGIS process (PID $($existingFe.Pid), $($existingFe.CommandLine)). Refusing to stop it or silently switch ports."
        exit 1
    }
} else {
    Write-Host "Starting AEGIS frontend on port $FrontendPort (--strictPort)..." -ForegroundColor Cyan
    Remove-Item -Path $FrontendStdoutLog, $FrontendStderrLog -Force -ErrorAction SilentlyContinue
    $frontendProc = Start-Process -FilePath $nodeExe `
        -ArgumentList @("`"$viteBin`"", "--port", "$FrontendPort", "--strictPort") `
        -WorkingDirectory $FrontendDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $FrontendStdoutLog `
        -RedirectStandardError $FrontendStderrLog `
        -PassThru
    $frontendPid = $frontendProc.Id

    $feDeadline = (Get-Date).AddSeconds(30)
    $feReadyOk = $false
    $lastFeReason = "Waiting for startup..."
    while ((Get-Date) -lt $feDeadline) {
        if ($frontendProc.HasExited) {
            Write-Host "ERROR: AEGIS frontend terminated unexpectedly during startup (exit code $($frontendProc.ExitCode))." -ForegroundColor Red
            Show-LogTail -Label "Frontend" -StdoutPath $FrontendStdoutLog -StderrPath $FrontendStderrLog
            exit 1
        }
        $check = Test-FrontendReady -Port $FrontendPort -ExpectedApiUrl $expectedApiUrl
        if ($check.Ok) {
            $feReadyOk = $true
            Write-Host "Frontend ready on $FrontendOrigin (PID $frontendPid, API=$expectedApiUrl)." -ForegroundColor Green
            break
        }
        $lastFeReason = $check.Reason
        Start-Sleep -Milliseconds 500
    }

    if (-not $feReadyOk) {
        Write-Host "ERROR: AEGIS frontend failed readiness check within 30s: $lastFeReason" -ForegroundColor Red
        Show-LogTail -Label "Frontend" -StdoutPath $FrontendStdoutLog -StderrPath $FrontendStderrLog
        Stop-AegisProcessSafe -ProcessId $frontendPid -Role "frontend" | Out-Null
        exit 1
    }
}

# Persist PID metadata for clean future -Stop / -Restart without touching unrelated apps
$pidPayload = [ordered]@{
    startedAt    = (Get-Date).ToString("o")
    backendPid   = $backendPid
    backendPort  = $backendPort
    frontendPid  = $frontendPid
    frontendPort = $FrontendPort
    apiUrl       = $expectedApiUrl
} | ConvertTo-Json
[System.IO.File]::WriteAllText($PidFilePath, $pidPayload, (New-Object System.Text.UTF8Encoding($false)))

# --- Step 3: Verify backend health, MongoDB, CORS, and auth end-to-end ---
$finalHealth = Test-BackendHealth -Port $backendPort
$finalE2e = Test-CorsAndAuth -BackendPort $backendPort -Origin $FrontendOrigin

if (-not $finalHealth.Ok) {
    Write-Host "ERROR: Final backend health/MongoDB verification failed: $($finalHealth.Reason)" -ForegroundColor Red
    Show-LogTail -Label "Backend" -StdoutPath $BackendStdoutLog -StderrPath $BackendStderrLog
    exit 1
}
if (-not $finalE2e.CorsOk) {
    Write-Error "CORS verification failed: $($finalE2e.CorsMsg)"
    exit 1
}
if (-not $finalE2e.AuthOk) {
    Write-Error "Authentication connectivity verification failed: $($finalE2e.AuthMsg)"
    exit 1
}

Write-Host ""
Write-Host "=== AEGIS LOCAL ENVIRONMENT READY ===" -ForegroundColor Green
Write-Host "Website URL  : $FrontendOrigin"
Write-Host "Backend URL  : http://localhost:$backendPort (PID $backendPid)"
Write-Host "Health + DB  : $($finalHealth.Body)"
Write-Host "CORS Check   : PASS ($($finalE2e.CorsMsg))"
Write-Host "Auth Check   : PASS ($($finalE2e.AuthMsg))"
Write-Host "Logs         : $LogsDir"
foreach ($tp in @(3000, 3001)) {
    $tInfo = Get-ListeningPortInfo -Port $tp
    if ($tInfo) {
        Write-Host "Untouched    : Port $tp still owned by PID $($tInfo.Pid) ($($tInfo.Name))"
    }
}
exit 0
