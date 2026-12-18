; Extra steps for the installer. Tauri runs this one before it checks whether the app is running.
;
; When the app updates itself, it starts this installer and then exits. The installer can
; reach its check while the app is still closing. Windows cannot shut down a program that is
; already closing, so the update stopped with "Failed to kill 2FA Authenticator". Waiting
; here lets the app finish closing by itself. If it never does, the usual check takes over.
!macro NSIS_HOOK_PREINSTALL
  ${If} $UpdateMode = 1
    Push $R8
    Push $R9
    StrCpy $R8 0
    twofa_wait_for_exit:
      ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
        ; A program's file cannot be opened for writing while the program runs.
        ClearErrors
        FileOpen $R9 "$INSTDIR\${MAINBINARYNAME}.exe" a
        ${If} ${Errors}
          IntOp $R8 $R8 + 1
          ; Up to 15 seconds.
          ${If} $R8 < 150
            Sleep 100
            Goto twofa_wait_for_exit
          ${EndIf}
        ${Else}
          FileClose $R9
        ${EndIf}
      ${EndIf}
    Pop $R9
    Pop $R8
  ${EndIf}
!macroend
