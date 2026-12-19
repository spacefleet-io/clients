; Shared NSIS hooks for the Badger and Parrot installers (REL-WIN-14), included
; from each app's installer/installer.nsh.
;
; An update runs the previous version's uninstaller with
; `--updated --keep-shortcuts`. That uninstaller reads the flags through the
; StdUtils plugin; up to Badger 0.1.195 / Parrot 0.1.170 the plugin was
; unsigned (REL-WIN-13), so on a PC where Smart App Control was switched on
; after the install it is blocked, the flags read as unset, and the old
; uninstaller deletes the Desktop and Start-menu shortcuts. This installer then
; runs with keepShortcuts on (registry KeepShortcuts) and electron-builder never
; creates a missing link in that mode.
;
; So: note which shortcuts the old uninstaller would delete before anything
; runs, and after the install put back only those that were there at the start
; and are gone now. A shortcut the user deleted before the update is not there
; at the start and stays deleted.
!ifndef BUILD_UNINSTALLER
Var sfDesktopLinkAtStart
Var sfStartMenuLinkAtStart

!macro customInit
  ; setLinkVars only reads the install's registry entry and sets the link
  ; paths; the install section calls it again.
  !insertmacro setLinkVars
  StrCpy $sfDesktopLinkAtStart "0"
  StrCpy $sfStartMenuLinkAtStart "0"
  ${if} ${isUpdated}
    ${if} ${FileExists} "$oldDesktopLink"
      StrCpy $sfDesktopLinkAtStart "1"
    ${endIf}
    ${if} ${FileExists} "$oldStartMenuLink"
      StrCpy $sfStartMenuLinkAtStart "1"
    ${endIf}
  ${endIf}
!macroend

!macro customInstall
  ${if} $keepShortcuts == "true"
    !ifndef DO_NOT_CREATE_DESKTOP_SHORTCUT
      ${if} $sfDesktopLinkAtStart == "1"
      ${AndIfNot} ${FileExists} "$newDesktopLink"
        CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
        ClearErrors
        WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
        System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
      ${endIf}
    !endif
    !ifndef DO_NOT_CREATE_START_MENU_SHORTCUT
      ${if} $sfStartMenuLinkAtStart == "1"
      ${AndIfNot} ${FileExists} "$newStartMenuLink"
        !insertmacro createMenuDirectory
        CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
        ClearErrors
        WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
      ${endIf}
    !endif
  ${endIf}
!macroend
!endif
