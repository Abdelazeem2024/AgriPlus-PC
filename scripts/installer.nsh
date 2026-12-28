; Agri Plus — Seamless In-Place NSIS Upgrade Helpers
; 1) Detect existing per-user or per-machine install automatically so updates
;    never prompt to choose a different scope or install a second copy side-by-side.
; 2) Silently close a running instance of Agri Plus before replacing files.
; 3) Allow in-place file replacement even if an older uninstaller exits non-zero,
;    without blocking the user with "old version must be removed" dialogs, while
;    preserving %APPDATA%\Agri Plus (SQLite database + license).

!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    ${if} $hasPerUserInstallation == "1"
    ${andIf} $hasPerMachineInstallation == "0"
      StrCpy $isForceCurrentInstall "1"
    ${elseif} $hasPerMachineInstallation == "1"
    ${andIf} $hasPerUserInstallation == "0"
      StrCpy $isForceMachineInstall "1"
    ${endif}
  !endif
!macroend

!ifndef nsProcess::FindProcess
  !include "nsProcess.nsh"
!endif

!macro customCheckAppRunning
  ${if} ${isUpdated}
    ; Update path: wait for the verified app to quit itself. Never force-close
    ; an open shop or another Windows account. Before touching existing files,
    ; abort if an instance is still alive (or process lookup is uncertain).
    StrCpy $R8 0
    ${Do}
      ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R9
      ${if} $R9 == 603
        ${ExitDo}
      ${endif}
      IntOp $R8 $R8 + 1
      ${if} $R8 >= 30
        MessageBox MB_OK|MB_ICONEXCLAMATION "Agri Plus is still open. Close it normally and try the update again." /SD IDOK
        Quit
      ${endif}
      Sleep 500
    ${Loop}
  ${else}
    ; M17: التثبيت اليدوي كمان ما يقتلش البرنامج بالقوة أبداً — انتظار إغلاق طبيعي
    ; بمهلة، وبعدها إلغاء التثبيت برسالة، في كل المسارات.
    StrCpy $R8 0
    ${Do}
      ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R9
      ${if} $R9 == 603
        ${ExitDo}
      ${endif}
      IntOp $R8 $R8 + 1
      ${if} $R8 >= 30
        MessageBox MB_OK|MB_ICONEXCLAMATION "Agri Plus is still open. Close it normally and try installing again." /SD IDOK
        Quit
      ${endif}
      Sleep 500
    ${Loop}
  ${endif}
!macroend

!macro customUnInstallCheck
  ${if} ${errors}
    DetailPrint `Previous uninstaller was not launched cleanly; upgrading files in place.`
    ClearErrors
  ${endif}
  ${if} $R0 != 0
    DetailPrint `Previous uninstaller exited with code $R0; continuing in-place upgrade.`
    StrCpy $R0 0
  ${endif}
!macroend

!macro customUnInstallCheckCurrentUser
  ${if} ${errors}
    DetailPrint `Previous per-user uninstaller was not launched cleanly; upgrading files in place.`
    ClearErrors
  ${endif}
  ${if} $R0 != 0
    DetailPrint `Previous per-user uninstaller exited with code $R0; continuing in-place upgrade.`
    StrCpy $R0 0
  ${endif}
!macroend

; ١٢ ديسمبر: مجلد الحالة المشتركة على الجهاز (ساعة التجربة + سجل الترخيص).
; %APPDATA% لكل حساب ويندوز، فترخيص مشترك لازم مكان مشترك. المنشئ بينشئ المجلد ويدّي
; المستخدمين كتابة عليه — البرنامج نفسه بيحاول يكتب هناك ويرجع لملف الحساب لو فشل.
!macro customInstall
  ReadEnvStr $0 PROGRAMDATA
  ${If} $0 != ""
    CreateDirectory "$0\Agri Plus"
    ; M10: لا Modify للمستخدمين (كان يسمح لحساب تاني يقرأ/يعدّل/يمسح سجل الترخيص
    ; والتجربة). قراءة+كتابة بلا حذف، والكود نفسه مشفر في السجل.
    ; Upgrade: strip any old Users Modify/full ACE first, then grant create+append only
    ; (no W/write-data overwrite of existing shared record files).
    nsExec::Exec 'icacls "$0\Agri Plus" /remove:g *S-1-5-32-545 /T /C'
    Pop $R9
    nsExec::Exec 'icacls "$0\Agri Plus" /grant *S-1-5-32-545:(RX,WD,AD) /C'
    Pop $R9
    nsExec::Exec 'icacls "$0\Agri Plus" /grant *S-1-5-32-545:(OI)(CI)(RX,AD) /T /C'
    Pop $R9
  ${EndIf}
!macroend
