!macro customInstall
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Add the voicecheap command to PATH for new terminals?" /SD IDNO IDNO voicecheap_skip_path
  StrCpy $0 "User"
  ${If} $installMode == "all"
    StrCpy $0 "Machine"
  ${EndIf}
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -File "$INSTDIR\resources\cli\path.ps1" -Action Install -Scope $0'
  Pop $0
  ${If} $0 != 0
    ; /SD IDOK: a silent (/S) install must never wait on a dialog.
    MessageBox MB_OK|MB_ICONEXCLAMATION "VoiceCheap Local was installed, but its terminal command could not be added to PATH. Run $INSTDIR\resources\cli\voicecheap.exe directly." /SD IDOK
  ${EndIf}
  voicecheap_skip_path:
!macroend

!macro customUnInstall
  ; An update runs the old uninstaller first; if the update then rolls back, the
  ; restored files must still be on PATH. The new install can reuse the entry.
  ${IfNot} ${isUpdated}
    StrCpy $0 "User"
    ${If} $installMode == "all"
      StrCpy $0 "Machine"
    ${EndIf}
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -File "$INSTDIR\resources\cli\path.ps1" -Action Uninstall -Scope $0'
    Pop $0
    ${If} $0 != 0
      DetailPrint "Could not remove the optional CLI entry from PATH. Check the user or system PATH after uninstall."
    ${EndIf}
    ; Data is removed only through the app's validated cleanup plan. Never
    ; recursively remove a guessed folder or follow a junction at uninstall.
  ${EndIf}
!macroend
