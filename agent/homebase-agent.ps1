<#
Homebase agent. Tells your Homebase what is installed on this computer, and updates apps when someone in IT asks.

What it can do
  1. Send this computer's name, hardware, Windows version and list of installed apps.
  2. Update an app that is already installed, with winget, Windows' own installer.
What it can't do
  Run commands, install new apps, open files, or see what anyone does on this computer.

It asks Homebase every five minutes. Homebase never connects to this computer, so no port is opened.

Set up (in a PowerShell window opened as administrator; Homebase gives you this line under Apps):
  & ([scriptblock]::Create((irm https://homebase.example/agent.ps1))) -Install -Server https://homebase.example -Key ...
  Add -LookOnly to report apps but never update anything, whatever Homebase asks.
See what it would send, without sending it:   .\homebase-agent.ps1 -Show
Remove it:   & "$env:ProgramFiles\Homebase Agent\homebase-agent.ps1" -Uninstall
#>
[CmdletBinding()]
param(
    [switch]$Install, [switch]$Uninstall, [switch]$Show, [switch]$LookOnly,
    [string]$Server, [string]$Key
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Version = '1.0'
$TaskName = 'Homebase Agent'
$Folder = Join-Path $env:ProgramFiles 'Homebase Agent'
$MaxMinutes = 30
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

function Test-Admin {
    $me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# The agent runs with full rights, so it only trusts a server it reaches over HTTPS. This computer itself is fine too.
function Assert-Server([string]$Url) {
    $u = $null
    if (-not [Uri]::TryCreate($Url, [UriKind]::Absolute, [ref]$u)) { throw 'Give the address of your Homebase, for example https://homebase.yourcompany.internal' }
    if ($u.Scheme -ne 'https' -and -not ($u.Scheme -eq 'http' -and $u.IsLoopback)) { throw 'The address has to start with https://. See the install guide on how to turn that on.' }
}

function Send-Homebase($Config, [string]$Path, $Body) {
    $json = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $Body -Depth 5 -Compress))
    $head = @{}
    if ($Config.token) { $head.Authorization = "Bearer $($Config.token)" }
    Invoke-RestMethod -Method Post -Uri "$($Config.server)/api/agent/$Path" -Body $json -ContentType 'application/json' -Headers $head -TimeoutSec 60
}

function Get-Winget {
    # The system account has no winget command of its own, so look where Windows keeps it.
    $all = Get-ChildItem "$env:ProgramFiles\WindowsApps\Microsoft.DesktopAppInstaller_*_8wekyb3d8bbwe\winget.exe" -ErrorAction SilentlyContinue
    $best = $all | Sort-Object { try { [version]($_.Directory.Name -split '_')[1] } catch { [version]'0.0' } } | Select-Object -Last 1
    if ($best) { return $best.FullName }
    $cmd = Get-Command winget.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
}

# Reads winget's table. Windows translates the headings, so only their positions are used.
function ConvertFrom-WingetTable([string[]]$Lines) {
    $at = -1
    for ($i = 1; $i -lt $Lines.Count; $i++) { if ($Lines[$i] -match '^-{20,}\s*$') { $at = $i; break } }
    if ($at -lt 1) { return }
    $head = $Lines[$at - 1] -replace '^.*\r', ''
    $starts = @([regex]::Matches($head, '\S+') | ForEach-Object { $_.Index })
    if ($starts.Count -lt 4) { return }
    foreach ($line in $Lines[($at + 1)..($Lines.Count)]) {
        if (-not $line -or $line.Length -le $starts[2]) { continue }
        # A closing remark such as '3 upgrades available' runs across the columns.
        if ($line[$starts[1] - 1] -ne ' ' -or $line[$starts[2] - 1] -ne ' ') { continue }
        $cell = { param($n)
            if ($line.Length -le $starts[$n]) { return '' }
            $end = if ($n + 1 -lt $starts.Count) { [Math]::Min($starts[$n + 1], $line.Length) } else { $line.Length }
            $line.Substring($starts[$n], $end - $starts[$n]).Trim()
        }
        $id = & $cell 1
        if ($id -notmatch '^[A-Za-z0-9][A-Za-z0-9._+-]+$') { continue }
        [pscustomobject]@{ Name = & $cell 0; Id = $id; Version = & $cell 2; Latest = & $cell 3 }
    }
}

function Get-Packages {
    $exe = Get-Winget
    if (-not $exe) { return }
    $before = [Console]::OutputEncoding
    try {
        [Console]::OutputEncoding = [Text.Encoding]::UTF8
        $ErrorActionPreference = 'Continue'
        $lines = & $exe list --source winget --disable-interactivity 2>$null
        ConvertFrom-WingetTable @($lines)
    } finally { [Console]::OutputEncoding = $before }
}

function Get-Apps {
    $keys = @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
    # Apps someone installed just for themselves, for people who are signed in now.
    $keys += @(Get-ChildItem 'Registry::HKEY_USERS' -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^S-1-(5-21|12-1)-[\d-]+$' } |
        ForEach-Object { "Registry::HKEY_USERS\$($_.PSChildName)\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*" })
    $packs = @(Get-Packages)
    $byName = @{}
    foreach ($p in $packs) { if (-not $byName.ContainsKey($p.Name)) { $byName[$p.Name] = $p } }
    $used = @{}; $out = @{}
    foreach ($a in Get-ItemProperty $keys -ErrorAction SilentlyContinue) {
        # Leave out the parts and patches that Windows itself hides from its list.
        if (-not $a.DisplayName -or $a.SystemComponent -eq 1 -or $a.ParentKeyName -or $a.ReleaseType -in 'Security Update', 'Update Rollup', 'Hotfix') { continue }
        $name = "$($a.DisplayName)".Trim(); $p = $byName[$name]
        if ($p) { $used[$p.Id] = $true }
        $out["$name|$($a.DisplayVersion)".ToLower()] = @{
            name = $name; version = "$($a.DisplayVersion)"; publisher = "$($a.Publisher)"; package = "$($p.Id)"; latest = "$($p.Latest)"
        }
    }
    # Apps from the Microsoft Store kind have no entry above. Building blocks for other apps are left out.
    foreach ($p in $packs) {
        if ($used[$p.Id] -or $p.Id -match '^Microsoft\.(WindowsAppRuntime|VCLibs|UI\.Xaml|DotNet\.Native)') { continue }
        $out["$($p.Name)|$($p.Version)".ToLower()] = @{ name = $p.Name; version = $p.Version; publisher = ''; package = $p.Id; latest = $p.Latest }
    }
    @($out.Values | Sort-Object { $_.name })
}

function Get-Report {
    $sys = Get-CimInstance Win32_ComputerSystem; $bios = Get-CimInstance Win32_BIOS; $os = Get-CimInstance Win32_OperatingSystem
    $disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$env:SystemDrive'"
    $serial = "$($bios.SerialNumber)".Trim()
    if ($serial -match '^(System Serial Number|To Be Filled.*|Default string|None|0+)$') { $serial = $null }
    @{
        os = "$($os.Caption)" -replace '^Microsoft ', ''; maker = "$($sys.Manufacturer)"; model = "$($sys.Model)"; serial = $serial
        ram_gb = [int][Math]::Round($sys.TotalPhysicalMemory / 1GB); disk_gb = [int][Math]::Round($disk.Size / 1GB); disk_free_gb = [int][Math]::Floor($disk.FreeSpace / 1GB)
        apps = @(Get-Apps)
    }
}

function Test-Restart {
    (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') -or
    (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired')
}

# Updates one app. The name and version are checked again here, so even a broken server can't make this run anything else.
function Update-App($Job, $Packages) {
    if ("$($Job.package)" -notmatch '^[A-Za-z0-9][A-Za-z0-9._+-]{1,150}$' -or "$($Job.to_version)" -notmatch '^[A-Za-z0-9][A-Za-z0-9._+-]{0,70}$') { return 0x8A150014 }
    if (-not ($Packages | Where-Object { $_.Id -ceq $Job.package })) { return 0x8A150014 }
    $words = @('upgrade', '--id', $Job.package, '--exact', '--version', $Job.to_version, '--source', 'winget', '--silent',
        '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity')
    $p = Start-Process -FilePath (Get-Winget) -ArgumentList $words -PassThru -WindowStyle Hidden
    $null = $p.Handle  # without this, Windows PowerShell forgets the exit code
    if (-not $p.WaitForExit($MaxMinutes * 60000)) { try { $p.Kill() } catch { }; return 1460 }
    $p.ExitCode
}

function Invoke-Agent {
    $config = Get-Content (Join-Path $PSScriptRoot 'agent.json') -Raw | ConvertFrom-Json
    Assert-Server $config.server
    $can = -not $config.look_only -and [bool](Get-Winget)
    $say = Send-Homebase $config 'checkin' @{ version = $Version; can_update = $can; needs_restart = [bool](Test-Restart) }
    $jobs = @($say.updates | Where-Object { $_ })
    if ($can -and $jobs.Count) {
        $packages = @(Get-Packages)
        foreach ($job in $jobs) {
            if (-not (Send-Homebase $config "updates/$($job.id)" @{ state = 'running' }).go) { continue }
            $code = 1
            try { $code = Update-App $job $packages } catch { Write-Warning $_ }
            $null = Send-Homebase $config "updates/$($job.id)" @{ state = 'done'; code = [int64]$code }
        }
    }
    if ($say.scan -or $jobs.Count -or -not (Test-Recent $config)) {
        $null = Send-Homebase $config 'report' (Get-Report)
        [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'last-report.txt'), (Get-Date).ToUniversalTime().ToString('o'))
    }
}

# The full list goes out every six hours, or when someone asks.
function Test-Recent {
    $f = Join-Path $PSScriptRoot 'last-report.txt'
    (Test-Path $f) -and ((Get-Date) - (Get-Item $f).LastWriteTime).TotalHours -lt 6
}

function Install-Agent {
    if (-not (Test-Admin)) { throw 'Open PowerShell as administrator first (right-click, Run as administrator).' }
    $Server = $Server.TrimEnd('/'); Assert-Server $Server
    if (-not $Key) { throw 'The key is missing. Copy the whole line from Homebase, under Apps.' }
    $guid = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Cryptography').MachineGuid
    $new = Send-Homebase @{ server = $Server } 'join' @{ key = $Key; machine = "$guid/$env:COMPUTERNAME"; host = $env:COMPUTERNAME }
    # Program Files can only be changed by administrators, and the token inside only read by them.
    $null = New-Item -ItemType Directory -Force $Folder
    Invoke-WebRequest "$Server/agent.ps1" -OutFile "$Folder\homebase-agent.ps1" -UseBasicParsing
    $file = "$Folder\agent.json"
    [IO.File]::WriteAllText($file, '')
    $null = icacls $file /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F'
    if ($LASTEXITCODE) { throw 'The settings file could not be locked down, so nothing was installed.' }
    [IO.File]::WriteAllText($file, (ConvertTo-Json @{ server = $Server; token = $new.token; look_only = [bool]$LookOnly }))

    $run = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$Folder\homebase-agent.ps1`""
    $when = New-ScheduledTaskTrigger -Once -At (Get-Date).AddSeconds(15) -RepetitionInterval (New-TimeSpan -Minutes 5)
    $how = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 6)
    $who = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest
    $null = Register-ScheduledTask -TaskName $TaskName -Action $run -Trigger $when -Settings $how -Principal $who -Force -Description 'Tells Homebase which apps are installed and updates them when IT asks.'
    Write-Host "Done. $env:COMPUTERNAME shows up in Homebase, under Apps, within a minute or two."
}

function Uninstall-Agent {
    if (-not (Test-Admin)) { throw 'Open PowerShell as administrator first (right-click, Run as administrator).' }
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    if (Test-Path $Folder) { Remove-Item $Folder -Recurse -Force }
    Write-Host 'The Homebase agent is gone. An admin can take this computer off the list in Homebase.'
}

if ($Install) { Install-Agent }
elseif ($Uninstall) { Uninstall-Agent }
elseif ($Show) { ConvertTo-Json (Get-Report) -Depth 5 }
else { Invoke-Agent }
