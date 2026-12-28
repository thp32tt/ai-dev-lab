# Changes only a visible per-user Start Menu shortcut, only when invoked.
[CmdletBinding(SupportsShouldProcess=$true)]
param([Parameter(Mandatory=$true)][ValidateSet('Install','Remove','Status')][string]$Action)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$exe = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\client\bin\PCOff.exe'))
$startup = [Environment]::GetFolderPath([Environment+SpecialFolder]::Startup)
if ([string]::IsNullOrWhiteSpace($startup) -or !(Test-Path -LiteralPath $startup -PathType Container)) {
    throw 'The current user Startup folder is unavailable. No changes made.'
}
$target = Join-Path $startup 'PCOffNotifier.lnk'
$marker = 'PCOffNotifier: voluntary employee reminder'
$wsh = New-Object -ComObject WScript.Shell
$link = $wsh.CreateShortcut($target)
$exists = Test-Path -LiteralPath $target -PathType Leaf
$owned = $exists -and $link.Description -eq $marker -and [string]::Equals(
    $link.TargetPath, $exe, [StringComparison]::OrdinalIgnoreCase
) -and [string]::IsNullOrEmpty($link.Arguments)
if ($Action -eq 'Status') {
    if ($owned) { 'Enabled: '+$target } elseif ($exists) {'Different shortcut already exists: '+$target} else {'Disabled.'}
    return
}
if ($exists -and !$owned) { throw 'Another shortcut uses this name. No changes made.' }
if ($Action -eq 'Remove') {
    if ($owned -and $PSCmdlet.ShouldProcess($target,'Remove this shortcut')) { Remove-Item -LiteralPath $target }
    return
}
if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw ('PCOff.exe is missing: '+$exe) }
if ($owned) { 'Already enabled.'; return }
if ($PSCmdlet.ShouldProcess($target,'Add current-user Startup shortcut')) {
    $link.TargetPath = $exe
    $link.Arguments = ''
    $link.WorkingDirectory = [IO.Path]::GetDirectoryName($exe)
    $link.Description = $marker
    $link.Save()
    'Enabled for the next sign-in. The application was not started.'
}
