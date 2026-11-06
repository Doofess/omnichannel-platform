; Included by electron-builder's NSIS script (nsis.include).
; The auto-updater keeps its download cache under %LOCALAPPDATA%\<package name>-updater. Uninstall removes it, but an
; update runs the old uninstaller too (${isUpdated}), and then the cache is still in use. User data in
; %APPDATA%\gymbro-staff-staging (the app's userData) is never touched here.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$LOCALAPPDATA\gymbro-staff-staging-updater"
  ${endIf}
!macroend
