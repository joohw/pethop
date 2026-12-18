!macro customInstall
  ; Clients released before 2.0.250 launch updates with /S only. Keep that
  ; upgrade path able to restart, while avoiding a duplicate launch when the
  ; current client already supplies --force-run.
  ${If} ${Silent}
  ${AndIfNot} ${isForceRun}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "--updated"
  ${EndIf}
!macroend
