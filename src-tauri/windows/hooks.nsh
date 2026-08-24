!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Stopping the verified Penny shared runtime before uninstall..."
  nsExec::ExecToLog '"$INSTDIR\penny-node.exe" "$INSTDIR\penny-runtime\scripts\penny-runtime-host.js" stop --state-dir "$APPDATA\com.bitofshoe.pennyos\runtime" --runtime-root "$INSTDIR\penny-runtime" --server "$INSTDIR\penny-runtime\server.js" --executable "$INSTDIR\penny-node.exe" --force --json'
  Sleep 500
!macroend
