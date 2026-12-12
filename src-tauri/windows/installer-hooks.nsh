; Stop the bundled agent-platformd before its exe is overwritten or removed.
; Force-closing Portal (which the installer does) skips the app's own cleanup and
; leaves the sidecar running, and the install aborts with "Can't write".
; So close Portal first, then the sidecar.
; Only the sidecar running from this install's own path: a dev build has its own
; agent-platformd on its own port and database (portal-core's `platform_daemon`),
; and overwriting this exe is no reason to stop it. `KillProcessCurrentUser`
; matches by process name alone, which stopped every one of them, so the kill is
; scoped by path here instead.
!macro STOP_PORTAL_AND_SIDECAR
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  nsExec::ExecToLog 'powershell -NoProfile -NonInteractive -Command "Get-Process agent-platformd -ErrorAction SilentlyContinue | Where-Object { $$_.Path -eq $\'$INSTDIR\agent-platformd.exe$\' } | Stop-Process -Force"'
  Pop $R0
  Sleep 1000 ; let Windows release the file handle
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro STOP_PORTAL_AND_SIDECAR
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro STOP_PORTAL_AND_SIDECAR
!macroend
