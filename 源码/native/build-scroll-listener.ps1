$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
$source = Join-Path $PSScriptRoot 'ScrollListener.cs'
$output = Join-Path $PSScriptRoot 'ScrollListener.exe'
$keycaps = Join-Path $PSScriptRoot 'TypingKeycaps.cs'
$wpf = Join-Path (Split-Path $compiler) 'WPF'
& $compiler /nologo /target:exe /platform:anycpu /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
    "/reference:$wpf\UIAutomationClient.dll" "/reference:$wpf\UIAutomationTypes.dll" "/out:$output" $source $keycaps
if ($LASTEXITCODE -ne 0) { throw 'ScrollListener compilation failed.' }
$musicSource = Join-Path $PSScriptRoot 'MusicListener.cs'
$audioSource = Join-Path $PSScriptRoot 'AudioSessions.cs'
$musicOutput = Join-Path $PSScriptRoot 'MusicListener.exe'
$winrt = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\System.Runtime.WindowsRuntime.dll'
& $compiler /nologo /target:exe /platform:anycpu /optimize+ "/reference:$winrt" "/out:$musicOutput" $musicSource $audioSource
if ($LASTEXITCODE -ne 0) { throw 'MusicListener compilation failed.' }
