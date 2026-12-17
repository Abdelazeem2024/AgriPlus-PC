param([Parameter(Mandatory=$true)][string]$Installer)
$ErrorActionPreference = 'Stop'
# Exercise the shipped helper with the REAL installer, replacing only process
# creation with assertions so a hosted runner cannot install/change its profile.
$dir = Join-Path ([IO.Path]::GetTempPath()) ('agri-lock-' + [Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($dir)
try {
  $exePath = Join-Path $dir 'AgriPlus-Setup-x64.exe'
  Copy-Item -LiteralPath $Installer -Destination $exePath
  $v = [Diagnostics.FileVersionInfo]::GetVersionInfo($exePath).ProductVersion
  $env:AGRI_INSTALL_FILE = $exePath
  $env:AGRI_INSTALL_VERSION = $v
  $env:AGRI_INSTALL_SIZE = [string](Get-Item -LiteralPath $exePath).Length
  $hex = (Get-FileHash -LiteralPath $exePath -Algorithm SHA512).Hash
  $digest = New-Object byte[] 64
  for ($i = 0; $i -lt 64; $i++) { $digest[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16) }
  $env:AGRI_INSTALL_SHA512 = [Convert]::ToBase64String($digest)
  $sourcePath = Join-Path $PSScriptRoot '..\..\electron\updates\install-locked.ps1'
  $source = [IO.File]::ReadAllText($sourcePath)
  $needle = '$child = [Diagnostics.Process]::Start($info)'
  if ($source.IndexOf($needle) -lt 0) { throw 'Production launch site missing.' }
  $probe = @'
  $writeBlocked = $false
  $renameBlocked = $false
  try { $w = [IO.File]::Open($exe, 'Open', 'Write', 'ReadWrite'); $w.Dispose() } catch [IO.IOException] { $writeBlocked = $true } catch [UnauthorizedAccessException] { $writeBlocked = $true }
  try { [IO.File]::Move($exe, ($exe + '.moved')) } catch [IO.IOException] { $renameBlocked = $true } catch [UnauthorizedAccessException] { $renameBlocked = $true }
  $dirRenameBlocked = $false
  $where = [IO.Path]::GetDirectoryName($exe)
  try { [IO.Directory]::Move($where, ($where + '.moved')); [IO.Directory]::Move(($where + '.moved'), $where) } catch [IO.IOException] { $dirRenameBlocked = $true } catch [UnauthorizedAccessException] { $dirRenameBlocked = $true }
  if (!$writeBlocked -or !$renameBlocked -or !$dirRenameBlocked) { throw 'Installer could be changed between digest check and launch.' }
  [Console]::WriteLine('Windows measurement: locked installer blocks overwrite and rename at launch site.')
  $child = New-Object IO.MemoryStream
'@
  $script = $source.Replace($needle, $probe)
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
  & powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand $encoded
  if ($LASTEXITCODE -ne 0) { throw 'Windows installer lock test failed.' }
  $env:AGRI_INSTALL_SHA512 = [Convert]::ToBase64String((New-Object byte[] 64))
  & powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand $encoded
  if ($LASTEXITCODE -ne 1) { throw 'Installer with wrong SHA-512 was not refused.' }
} finally { Remove-Item -LiteralPath $dir -Recurse -Force }
