function Set-PsOutputEncoding {
    param (
        [string]$CharCode = 'reset_encoding'
    )

    switch ($CharCode) {
        'utf8' {
            $PSDefaultParameterValues['*:Encoding'] = 'utf8'
            $global:OutputEncoding = [System.Text.Encoding]::UTF8
            [console]::OutputEncoding = [System.Text.Encoding]::UTF8
        }
        'sjis' {
            $PSDefaultParameterValues['*:Encoding'] = 'default'
            $global:OutputEncoding = [System.Text.Encoding]::GetEncoding('shift_jis')
            [console]::OutputEncoding = [System.Text.Encoding]::GetEncoding('shift_jis')
        }
        'ascii' {
            $PSDefaultParameterValues.Remove('*:Encoding')
            $global:OutputEncoding = [System.Text.Encoding]::ASCII
            [console]::OutputEncoding = [System.Text.Encoding]::ASCII
        }
        'rm_encoding' {
            $PSDefaultParameterValues.Remove('*:Encoding')
        }
        'reset_encoding' {
            $PSDefaultParameterValues.Remove('*:Encoding')

            if ($PSVersionTable.PSEdition -eq 'Core') {
                $global:OutputEncoding = [System.Text.Encoding]::UTF8
                [console]::OutputEncoding = [System.Text.Encoding]::GetEncoding('shift_jis')
            }
            else {
                $global:OutputEncoding = [System.Text.Encoding]::ASCII
                [console]::OutputEncoding = [System.Text.Encoding]::GetEncoding('shift_jis')
            }
        }
    }
}

function Test-InteractiveShell {
    if ($null -ne $script:IsInteractiveShell) {
        return $script:IsInteractiveShell
    }

    $normalizedArgs = @(
        [Environment]::GetCommandLineArgs() |
            ForEach-Object { $_.ToLowerInvariant() }
    )

    $hasNoExit = $normalizedArgs -contains '-noexit'
    $hasNonInteractive = $normalizedArgs -contains '-noninteractive'
    $hasCommand =
        ($normalizedArgs -contains '-command') -or
        ($normalizedArgs -contains '-c') -or
        ($normalizedArgs -contains '-encodedcommand') -or
        ($normalizedArgs -contains '-e')
    $hasFile =
        ($normalizedArgs -contains '-file') -or
        ($normalizedArgs -contains '-f')

    $script:IsInteractiveShell =
        [Environment]::UserInteractive -and
        $Host.Name -ne 'ServerRemoteHost' -and
        -not [Console]::IsInputRedirected -and
        -not [Console]::IsOutputRedirected -and
        -not $hasNonInteractive -and
        -not ($hasCommand -and -not $hasNoExit) -and
        -not ($hasFile -and -not $hasNoExit)

    return $script:IsInteractiveShell
}

if ($PSVersionTable.PSEdition -eq 'Core') {
    Set-PsOutputEncoding 'utf8'
}

if (Test-InteractiveShell) {
    Set-PSReadlineOption -HistoryNoDuplicates
    Set-PSReadlineOption -AddToHistoryHandler {
        param ($command)

        switch -regex ($command) {
            'SKIPHISTORY' { return $false }
            '^[a-z]$' { return $false }
            'exit' { return $false }
        }

        return $true
    }

    $WordDelimiters = ";:,.[]{}()/\|^&*-=+'`" !?@#$%&_<>「」（）『』『』［］、，。：；／"
    Set-PSReadlineOption -WordDelimiters $WordDelimiters
    Set-PSReadlineOption -PredictionViewStyle ListView
    Set-PSReadlineOption -PredictionSource HistoryAndPlugin
}

function lk() {
    Set-Location $(walk $args)
}

if (Test-InteractiveShell) {
    $script:DeferredProfile = {
        Import-Module -Name Microsoft.WinGet.CommandNotFound -ErrorAction SilentlyContinue
        Import-Module -Name CompletionPredictor -ErrorAction SilentlyContinue
    }

    $script:DeferredProfileState = [psmoduleinfo]::new($false)
    $script:DeferredProfileState.SessionState = $ExecutionContext.SessionState

    $script:DeferredProfileRunspace = [runspacefactory]::CreateRunspace($Host)
    $script:DeferredProfileRunspace.Open()
    $script:DeferredProfileRunspace.SessionStateProxy.SetVariable('GlobalState', $script:DeferredProfileState)
    $script:DeferredProfileRunspace.SessionStateProxy.SetVariable('DeferredProfile', $script:DeferredProfile)

    $script:DeferredProfilePowerShell = [powershell]::Create()
    $script:DeferredProfilePowerShell.Runspace = $script:DeferredProfileRunspace

    $null = $script:DeferredProfilePowerShell.AddScript({
        Start-Sleep -Milliseconds 200
        do { Start-Sleep -Milliseconds 200 } until (Get-Command Import-Module -ErrorAction Ignore)

        . $GlobalState {
            . $DeferredProfile
        }
    }.ToString()).BeginInvoke()
}

# ~/.claude/skills と ~/.agents/skills を両方読んでしまうことへの対処
$env:OPENCODE_DISABLE_CLAUDE_CODE=1

# herdr のペインには SSH_CONNECTION / SSH_CLIENT が引き継がれないので、pi が手元へ OSC 52 を出すよう明示する。
$env:PI_CLIPBOARD_OSC52 = "1"

# Ctrl-J が機能しなかったりクリップボードからの貼り付けが壊れたりするので
$env:HERDR_WINDOWS_INPUT_PROBE="vt"

function claude {
    & claude.exe --settings "$HOME/.claude/settings-chezmoi.json" --mcp-config="$HOME/.config/mcp/mcp.json" @args
}

# codex は --profile を実行系コマンド以外（update、login など）に付けるとエラーで止まる。
# それらのコマンドでは --profile を付けずに渡す。
$CodexNoProfileCommands = @('agents', 'login', 'logout', 'plugin', 'app-server', 'remote-control', 'app', 'completion', 'update', 'doctor', 'apply', 'a', 'cloud', 'exec-server', 'features', 'migrate-rollouts', 'help')

function codex {
    $command = Get-Command codex -CommandType Application,ExternalScript -ErrorAction Stop | Select-Object -First 1
    $first = if ($args.Count -gt 0) { [string]$args[0] } else { '' }
    $second = if ($args.Count -gt 1) { [string]$args[1] } else { '' }
    if ($first -cin $CodexNoProfileCommands -or ($first -ceq 'debug' -and $second -cne 'prompt-input')) {
        & $command.Source @args
    } else {
        & $command.Source --profile chezmoi @args
    }
}

# 普段の対話起動だけを測る。標準入力、既存の計測、リモート操作などは素通し。
if (Test-InteractiveShell) {
    function nvim {
        if ($MyInvocation.ExpectingInput) {
            $input | nvim.exe @args
            return
        }
        if ($args -match '^[-+]' -or $env:NVIM_APPNAME) {
            nvim.exe @args
            return
        }

        $start = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        try {
            $dir = [IO.Directory]::CreateDirectory("$env:LOCALAPPDATA\nvim-startup").FullName
            $log = Join-Path $dir "pwsh-$start-$PID.log"
        } catch {
            nvim.exe @args
            return
        }

        nvim.exe --startuptime $log @args

        # 起動経路でログを走査しない。正常・低速は別枠で、起動できなかった回も期限で掃除する。
        try {
            $cutoff = [DateTime]::UtcNow.AddDays(-14)
            $count = @{ slow = 0; normal = 0 }
            foreach ($item in (Get-ChildItem -LiteralPath $dir -Filter 'pwsh-*.log' -File | Sort-Object Name -Descending)) {
                if ($item.Name -notmatch '^pwsh-\d+-\d+\.log$') { continue }
                $base = Join-Path $dir $item.BaseName
                $kind = if ([IO.File]::Exists("$base.slow.json")) { 'slow' } else { 'normal' }
                $meta = "$base.$kind.json"
                if ($item.LastWriteTimeUtc -ge $cutoff) {
                    if (-not [IO.File]::Exists($meta)) { continue }
                    $count[$kind]++
                    if ($count[$kind] -le 20) { continue }
                }
                [IO.File]::Delete($item.FullName)
                [IO.File]::Delete($meta)
            }
        } catch {
            Write-Verbose "Neovim startup log cleanup: $_"
        }
    }
}
