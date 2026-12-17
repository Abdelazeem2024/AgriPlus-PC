param([string]$Project)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$nodeDir = Join-Path $env:LOCALAPPDATA 'AgriPlusUpdateTool\runtime'
$node = Join-Path $nodeDir 'node-v24.24.0-win-x64.exe'
$nodeHash = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
$keyDir = Join-Path $env:LOCALAPPDATA 'AgriPlusUpdateSigning'
$private = Join-Path $keyDir 'update-private.pem'
$public = Join-Path $keyDir 'update-public.pem'
$cli = Join-Path $Project 'scripts\update-release.cjs'
$yes = [System.Windows.Forms.DialogResult]::Yes
function Alert([string]$s) { [void][System.Windows.Forms.MessageBox]::Show($s, 'Agri Plus') }
function VerifiedRuntime {
  if ([System.IO.File]::Exists($node) -and (Get-FileHash -Path $node -Algorithm SHA256).Hash.ToLowerInvariant() -eq $nodeHash) { return }
  if ([System.Windows.Forms.MessageBox]::Show('الأداة محتاجة تنزّل نسخة Node الرسمية مرة واحدة. اضغط نعم للمتابعة.', 'Agri Plus', 'YesNo') -ne $yes) { throw 'العملية اتلغت.' }
  [void][System.IO.Directory]::CreateDirectory($nodeDir)
  $tmp = Join-Path $nodeDir ([Guid]::NewGuid().ToString('N') + '.tmp')
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/v24.24.0/win-x64/node.exe' -OutFile $tmp -TimeoutSec 60
    if ((Get-FileHash -Path $tmp -Algorithm SHA256).Hash.ToLowerInvariant() -ne $nodeHash) { throw 'تنزيل أداة التوقيع ما عداش التحقق.' }
    Move-Item -LiteralPath $tmp -Destination $node -Force
  } finally { if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force } }
}
function SignCommand([string[]]$items) {
  VerifiedRuntime
  & $node $cli @items
  if ($LASTEXITCODE -ne 0) { throw 'الخطوة ما كملتش. اتأكد إن الملفات الصحيحة موجودة وإنك بتستخدم نفس مفتاح الإصدار.' }
}
function EnsureKeys {
  [void][System.IO.Directory]::CreateDirectory($keyDir)
  if (!(Test-Path -LiteralPath $private) -and !(Test-Path -LiteralPath $public)) { SignCommand @('keygen',$private,$public) }
  if (!(Test-Path -LiteralPath $private) -or !(Test-Path -LiteralPath $public)) { throw 'أحد ملفات المفتاح مفقود. رجّع النسخة الاحتياطية على نفس الجهاز. ما تعملش مفتاح جديد للتطبيقات المثبتة.' }
}
$form = New-Object Windows.Forms.Form
$form.Text = 'Agri Plus | تجهيز تحديث الكمبيوتر'
$form.Size = New-Object Drawing.Size(560,340)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.RightToLeft = 'Yes'
$form.RightToLeftLayout = $true
function Button([int]$y,[string]$label,[scriptblock]$script) {
  $b = New-Object Windows.Forms.Button
  $b.Text = $label; $b.Location = New-Object Drawing.Point(26,$y); $b.Size = New-Object Drawing.Size(500,42)
  $b.Tag = $script
  $b.Add_Click({
    param($sender, $eventArgs)
    $dialog = $sender.FindForm()
    $dialog.UseWaitCursor = $true
    try { & ([scriptblock]$sender.Tag) } catch { Alert $_.Exception.Message } finally { $dialog.UseWaitCursor = $false }
  })
  $form.Controls.Add($b)
}
Button 18 '١. جهّز مفتاح التحديث داخل المصدر قبل الرفع' {
  EnsureKeys
  SignCommand @('embed',$public)
  Alert 'المصدر جاهز للرفع في مستودع الكود الخاص. المفتاح الخاص خارج مجلد المصدر، ما ترفعوش وما تبعتوش. احتفظ بنسخة مشفرة منه عندك.'
}
function EnterValue([string]$title,[string]$prompt,[string]$initial) {
  Add-Type -AssemblyName Microsoft.VisualBasic
  return [Microsoft.VisualBasic.Interaction]::InputBox($prompt,$title,$initial)
}
function PickFile([string]$title,[string]$filter) {
  $dlg = New-Object Windows.Forms.OpenFileDialog
  $dlg.Title = $title; $dlg.Filter = $filter; $dlg.CheckFileExists = $true
  if ($dlg.ShowDialog($form) -eq 'OK') { return $dlg.FileName }
  return $null
}
function PickOutput {
  $dlg = New-Object Windows.Forms.SaveFileDialog
  $dlg.FileName = 'windows-update.json'; $dlg.Filter = 'JSON (*.json)|*.json'; $dlg.OverwritePrompt = $false
  if ($dlg.ShowDialog($form) -eq 'OK') {
    if ([IO.Path]::GetFileName($dlg.FileName) -cne 'windows-update.json') { throw 'اسم الملف لازم يكون windows-update.json.' }
    if (Test-Path -LiteralPath $dlg.FileName) { throw 'اختار مجلد تاني، الملف القديم مش هيتكتب فوقه.' }
    return $dlg.FileName
  }
  return $null
}
function PickFolder([string]$title) {
  $dlg = New-Object Windows.Forms.FolderBrowserDialog
  $dlg.Description = $title
  $dlg.ShowNewFolderButton = $false
  if ($dlg.ShowDialog($form) -eq 'OK') { return $dlg.SelectedPath }
  return $null
}
Button 70 '٢. وقّع ملف التحديث بعد تنزيل المثبّت المبني' {
  EnsureKeys
  $exe = PickFile 'اختار AgriPlus-Setup-x64.exe من بناء GitHub' 'AgriPlus installer|AgriPlus-Setup-x64.exe'
  if (!$exe) { return }
  $version = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($exe).ProductVersion
  if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'رقم النسخة مش واضح في المثبّت.' }
  $tag = EnterValue 'اسم الـtag' 'استخدم نفس الاسم بالضبط عند عمل Release على GitHub:' ("v"+$version)
  if (!$tag) { return }
  $out = PickOutput
  if (!$out) { return }
  SignCommand @('sign',$private,$exe,$version,$tag,$out)
  Alert "ملف التحديث اتوقّع. اسم الـtag: $tag. ارفع المثبت وwindows-update.json فقط في Assets."
}
Button 122 '٣. جدّد صلاحية بيان موجود من غير إعادة بناء' {
  EnsureKeys
  $old = PickFile 'اختار بيان التحديث الموقع القديم' 'JSON|*.json'
  if (!$old) { return }
  $out = PickOutput
  if (!$out) { return }
  SignCommand @('renew',$private,$old,$out)
  Alert 'ارفع البيان الجديد بنفس الاسم في Release جديد. البيان يشير لنفس المثبّت القديم، فلا تعيد رفعه.'
}
Button 174 '٤. حط المفتاح العام في نسخة الهاتف' {
  EnsureKeys
  $tree = PickFolder 'اختار مجلد شجرة نسخة الهاتف (فيه package.json ومجلد public)'
  if (!$tree) { return }
  SignCommand @('pubkey-hex',$public,$tree)
  Alert 'المفتاح العام اتكتب في public\update-pubkey.txt في نسخة الهاتف. المفتاح الخاص ما اتحركش من مكانه.'
}
[void]$form.ShowDialog()