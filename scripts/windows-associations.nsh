; The Tauri template inserts these macros for the per-user NSIS install only.
; Register media and subtitle choices without changing any player or editor.
!macro VSFFormats Action
  !insertmacro ${Action} srt
  !insertmacro ${Action} ass
  !insertmacro ${Action} ssa
  !insertmacro ${Action} vtt
  !insertmacro ${Action} mkv
  !insertmacro ${Action} mp4
  !insertmacro ${Action} mov
  !insertmacro ${Action} avi
  !insertmacro ${Action} webm
  !insertmacro ${Action} m4v
  !insertmacro ${Action} mpg
  !insertmacro ${Action} mpeg
  !insertmacro ${Action} ts
  !insertmacro ${Action} m2ts
  !insertmacro ${Action} wmv
  !insertmacro ${Action} flv
  !insertmacro ${Action} ogv
  !insertmacro ${Action} wav
  !insertmacro ${Action} mp3
  !insertmacro ${Action} flac
  !insertmacro ${Action} m4a
  !insertmacro ${Action} aac
  !insertmacro ${Action} ogg
  !insertmacro ${Action} opus
!macroend

!macro VSFRegister Ext
  WriteRegStr HKCU "Software\Classes\.${Ext}\OpenWithProgids" "VisualSubForge.File" ""
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.${Ext}\shell\VisualSubForge" "" "Open with VisualSubForge"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.${Ext}\shell\VisualSubForge\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" -- "%1"'
!macroend

!macro VSFUnregister Ext
  DeleteRegValue HKCU "Software\Classes\.${Ext}\OpenWithProgids" "VisualSubForge.File"
  DeleteRegKey /ifempty HKCU "Software\Classes\.${Ext}\OpenWithProgids"
  DeleteRegKey /ifempty HKCU "Software\Classes\.${Ext}"
  ReadRegStr $0 HKCU "Software\Classes\SystemFileAssociations\.${Ext}\shell\VisualSubForge\command" ""
  ${If} $0 == '"$INSTDIR\${MAINBINARYNAME}.exe" -- "%1"'
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.${Ext}\shell\VisualSubForge"
    DeleteRegKey /ifempty HKCU "Software\Classes\SystemFileAssociations\.${Ext}\shell"
    DeleteRegKey /ifempty HKCU "Software\Classes\SystemFileAssociations\.${Ext}"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Push $0
  ; Check the merged view before assigning an unclaimed project extension.
  ReadRegStr $0 HKCR ".vsfproject" ""
  ${If} $0 == ""
    WriteRegStr HKCU "Software\Classes\.vsfproject" "" "VisualSubForge.Project"
  ${EndIf}
  WriteRegStr HKCU "Software\Classes\.vsfproject\OpenWithProgids" "VisualSubForge.Project" ""
  WriteRegStr HKCU "Software\Classes\VisualSubForge.Project" "" "VisualSubForge project"
  WriteRegStr HKCU "Software\Classes\VisualSubForge.Project\DefaultIcon" "" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
  WriteRegStr HKCU "Software\Classes\VisualSubForge.Project\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" -- "%1"'
  WriteRegStr HKCU "Software\Classes\VisualSubForge.File" "" "VisualSubForge"
  WriteRegStr HKCU "Software\Classes\VisualSubForge.File\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" -- "%1"'
  !insertmacro VSFFormats VSFRegister
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  Pop $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Push $0
  ; An older installation must leave a replacement's registrations intact.
  ReadRegStr $0 HKCU "Software\Classes\VisualSubForge.Project\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\${MAINBINARYNAME}.exe" -- "%1"'
    ReadRegStr $0 HKCU "Software\Classes\.vsfproject" ""
    ${If} $0 == "VisualSubForge.Project"
      DeleteRegValue HKCU "Software\Classes\.vsfproject" ""
    ${EndIf}
    DeleteRegValue HKCU "Software\Classes\.vsfproject\OpenWithProgids" "VisualSubForge.Project"
    DeleteRegKey /ifempty HKCU "Software\Classes\.vsfproject\OpenWithProgids"
    DeleteRegKey /ifempty HKCU "Software\Classes\.vsfproject"
    DeleteRegKey HKCU "Software\Classes\VisualSubForge.Project"
  ${EndIf}
  ReadRegStr $0 HKCU "Software\Classes\VisualSubForge.File\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\${MAINBINARYNAME}.exe" -- "%1"'
    !insertmacro VSFFormats VSFUnregister
    DeleteRegKey HKCU "Software\Classes\VisualSubForge.File"
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  Pop $0
!macroend
