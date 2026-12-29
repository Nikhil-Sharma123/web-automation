# Runs ClickRental.spec.js repeatedly for a target duration, with a cooldown
# pause between runs so the CPU/fans get idle time instead of staying pegged
# for the whole 1-1.5h stretch. Each iteration starts and fully exits its own
# Chrome process, so there's nothing to clean up between iterations - the
# cooldown is what actually prevents heat buildup.
#
# Headed mode (a visible Chrome window) costs noticeably more GPU/CPU per
# iteration than headless - seen here as ~40s logins vs ~15s - so it leans
# on that cooldown more. Don't shrink -CooldownSeconds much below the default
# when running headed.
param(
    [int]$DurationMinutes = 90,
    [int]$CooldownSeconds = 120,
    [switch]$Headed
)

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$playwrightCli = Join-Path $root "node_modules\@playwright\test\cli.js"
$logFile = Join-Path $root "rental-soak-$(Get-Date -Format 'yyyyMMdd-HHmmss').log"
$deadline = (Get-Date).AddMinutes($DurationMinutes)
$iteration = 0
$passCount = 0
$failCount = 0

function Log($msg) {
    $line = "[$(Get-Date -Format 'HH:mm:ss')] $msg"
    Write-Host $line
    Add-Content -Path $logFile -Value $line
}

Log "Starting ClickRental soak run: ${DurationMinutes}min target, ${CooldownSeconds}s cooldown between runs."
Log "Log file: $logFile"

while ((Get-Date) -lt $deadline) {
    $iteration++
    Log "Iteration $iteration - starting test run"

    # Uses the raw .NET Process class instead of the Start-Process cmdlet.
    # Start-Process -NoNewWindow -PassThru has a known PowerShell bug where
    # .ExitCode comes back blank even after WaitForExit() - confirmed here
    # across both the .cmd shim and a direct node.exe invocation, so it isn't
    # a shim/quoting issue. [Process]::Start with a raw Arguments string
    # sidesteps both that bug and Start-Process's ArgumentList word-splitting
    # (an unquoted "--project=Google Chrome" would otherwise arrive as two args).
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "node"
    $psi.Arguments = "`"$playwrightCli`" test tests/ClickRental.spec.js --project=`"Google Chrome`" --reporter=./tests/ui-passfail-reporter.js,./tests/ui-html-report-generator.js" + $(if ($Headed) { " --headed" } else { "" })
    $psi.WorkingDirectory = $root
    $psi.UseShellExecute = $false

    $proc = [System.Diagnostics.Process]::Start($psi)

    # Best-effort: de-prioritize so this doesn't compete with foreground work
    # or push the CPU package to its thermal limit. Windows gives child
    # processes (node, then Chrome) this same priority class by default.
    try { $proc.PriorityClass = 'BelowNormal' } catch {}

    $proc.WaitForExit()
    $exitCode = $proc.ExitCode
    if ($exitCode -eq 0) { $passCount++ } else { $failCount++ }
    Log "Iteration $iteration finished with exit code $exitCode (pass=$passCount fail=$failCount)"

    if ((Get-Date) -ge $deadline) { break }

    Log "Cooling down for ${CooldownSeconds}s..."
    Start-Sleep -Seconds $CooldownSeconds
}

Log "Soak run complete: $iteration iteration(s), $passCount pass, $failCount fail."
