!include "nsDialogs.nsh"
!include "LogicLib.nsh"

Var PennyAddToPathCheckbox
Var PennyAddToPathState
Var PennyPathPreferenceLoaded

Page custom PennyPathPageCreate PennyPathPageLeave

Function PennyLoadPathPreference
  StrCmp $PennyPathPreferenceLoaded "1" done
  StrCpy $PennyPathPreferenceLoaded "1"
  StrCpy $PennyAddToPathState ${BST_CHECKED}
  ClearErrors
  ReadRegDWORD $0 HKCU "Software\PennyOS" "AddToPath"
  IfErrors done
  StrCpy $PennyAddToPathState $0
done:
FunctionEnd

Function PennyPathPageCreate
  Call PennyLoadPathPreference
  IfSilent skip
  nsDialogs::Create 1018
  Pop $0
  StrCmp $0 error skip

  ${NSD_CreateLabel} 0 0 100% 28u "Penny includes a native command-line client. You can add its installed folder to your current-user PATH so 'penny' works in new PowerShell, Command Prompt, and Windows Terminal sessions."
  Pop $0
  ${NSD_CreateCheckbox} 0 42u 100% 14u "Add the Penny command to my current-user PATH"
  Pop $PennyAddToPathCheckbox
  ${NSD_SetState} $PennyAddToPathCheckbox $PennyAddToPathState
  ${NSD_CreateLabel} 0 64u 100% 24u "This changes only your user PATH, preserves existing entries, and can be reversed by uninstalling or by running 'penny path disable'."
  Pop $0
  nsDialogs::Show
skip:
FunctionEnd

Function PennyPathPageLeave
  ${NSD_GetState} $PennyAddToPathCheckbox $PennyAddToPathState
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  Call PennyLoadPathPreference
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegDWORD HKCU "Software\PennyOS" "AddToPath" $PennyAddToPathState
  ${If} $PennyAddToPathState == ${BST_CHECKED}
    DetailPrint "Registering the Penny command in the current-user PATH..."
    nsExec::ExecToLog '"$INSTDIR\penny.exe" path enable --json'
  ${Else}
    DetailPrint "Keeping the Penny command out of the current-user PATH..."
    nsExec::ExecToLog '"$INSTDIR\penny.exe" path disable --json'
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Stopping the verified Penny shared runtime before uninstall..."
  nsExec::ExecToLog '"$INSTDIR\penny-node.exe" "$INSTDIR\penny-runtime\scripts\penny-runtime-host.js" stop --state-dir "$APPDATA\com.bitofshoe.pennyos\runtime" --runtime-root "$INSTDIR\penny-runtime" --server "$INSTDIR\penny-runtime\server.js" --executable "$INSTDIR\penny-node.exe" --force --json'
  Sleep 500
  DetailPrint "Removing the Penny install directory from the current-user PATH..."
  nsExec::ExecToLog '"$INSTDIR\penny.exe" path disable --json'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; A just-stopped Windows executable can retain its image mapping briefly.
  ; Retry only Penny's verified sidecar and the now-empty install directories.
  Sleep 1500
  Delete /REBOOTOK "$INSTDIR\penny-node.exe"
  RMDir /REBOOTOK "$INSTDIR\penny-runtime"
  RMDir /REBOOTOK "$INSTDIR"
!macroend
