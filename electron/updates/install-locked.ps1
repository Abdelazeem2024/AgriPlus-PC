$ErrorActionPreference = 'Stop'
$stream = $null
try {
  $exe = [System.IO.Path]::GetFullPath($env:AGRI_INSTALL_FILE)
  if ([System.IO.Path]::GetFileName($exe) -cne 'AgriPlus-Setup-x64.exe') { throw 'Unexpected installer filename.' }
  if (([System.IO.File]::GetAttributes($exe) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Reparse point is not an installer.' }
  # FileShare.Read allows the Windows image loader to read/execute but denies other opens for write/delete.
  $stream = [System.IO.File]::Open($exe, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  if ($stream.Length -ne [long]$env:AGRI_INSTALL_SIZE) { throw 'Installer size changed.' }
  $sha = [System.Security.Cryptography.SHA512]::Create()
  try { $digest = [Convert]::ToBase64String($sha.ComputeHash($stream)) } finally { $sha.Dispose() }
  if ($digest -cne $env:AGRI_INSTALL_SHA512) { throw 'Installer digest changed.' }
  if ([Diagnostics.FileVersionInfo]::GetVersionInfo($exe).ProductVersion -cne $env:AGRI_INSTALL_VERSION) { throw 'Installer version changed.' }
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $exe
  $info.Arguments = '--updated --force-run'
  $info.UseShellExecute = $false
  $child = [Diagnostics.Process]::Start($info)
  if ($null -eq $child) { throw 'Installer did not start.' }
  $child.Dispose()
} catch {
  [Console]::Error.WriteLine('Installer validation or launch failed; no fallback was used.')
  exit 1
} finally {
  if ($null -ne $stream) { $stream.Dispose() }
}
