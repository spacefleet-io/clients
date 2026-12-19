; Custom NSIS hooks for the per-user Parrot installer (included via nsis.include).
;
; Puts back the shortcuts an old uninstaller deleted during an update when Smart
; App Control blocked its unsigned plugins (REL-WIN-14).
!include "${PROJECT_DIR}\..\..\..\packages\desktop-platform-windows\packaging\restore-shortcuts.nsh"
