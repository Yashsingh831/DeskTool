; Adds Desk to "Open with" for one file type: its own class (Desk.<ext>) and an OpenWithProgids entry.
; Never writes the (default) value of .<ext>, so the user's default app stays as it is.
!macro deskOpenWith EXT NAME ICON
  WriteRegStr HKCU "Software\Classes\Desk.${EXT}" "" "${NAME}"
  WriteRegStr HKCU "Software\Classes\Desk.${EXT}\DefaultIcon" "" "$INSTDIR\resources\icons\${ICON}.ico"
  WriteRegStr HKCU "Software\Classes\Desk.${EXT}\shell\open\command" "" '"$INSTDIR\Desk.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.${EXT}\OpenWithProgids" "Desk.${EXT}" ""
!macroend
!macro deskNoOpenWith EXT
  DeleteRegKey HKCU "Software\Classes\Desk.${EXT}"
  DeleteRegValue HKCU "Software\Classes\.${EXT}\OpenWithProgids" "Desk.${EXT}"
!macroend
!define SHCNE_ASSOCCHANGED 0x08000000

; Extra Start Menu and Desktop shortcuts so Write, Grid and Show each look like their own program.
!macro customInstall
  CreateShortCut "$SMPROGRAMS\Desk Write.lnk" "$INSTDIR\Desk.exe" "--open=write" "$INSTDIR\resources\icons\write.ico" 0
  CreateShortCut "$SMPROGRAMS\Desk Grid.lnk" "$INSTDIR\Desk.exe" "--open=grid" "$INSTDIR\resources\icons\grid.ico" 0
  CreateShortCut "$SMPROGRAMS\Desk Show.lnk" "$INSTDIR\Desk.exe" "--open=show" "$INSTDIR\resources\icons\show.ico" 0
  CreateShortCut "$DESKTOP\Desk Write.lnk" "$INSTDIR\Desk.exe" "--open=write" "$INSTDIR\resources\icons\write.ico" 0
  CreateShortCut "$DESKTOP\Desk Grid.lnk" "$INSTDIR\Desk.exe" "--open=grid" "$INSTDIR\resources\icons\grid.ico" 0
  CreateShortCut "$DESKTOP\Desk Show.lnk" "$INSTDIR\Desk.exe" "--open=show" "$INSTDIR\resources\icons\show.ico" 0
  !insertmacro deskOpenWith "docx" "Desk Write document" "write"
  !insertmacro deskOpenWith "xlsx" "Desk Grid workbook" "grid"
  !insertmacro deskOpenWith "xlsm" "Desk Grid workbook with macros" "grid"
  !insertmacro deskOpenWith "pptx" "Desk Show presentation" "show"
  System::Call 'shell32::SHChangeNotify(i ${SHCNE_ASSOCCHANGED}, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\Desk Write.lnk"
  Delete "$SMPROGRAMS\Desk Grid.lnk"
  Delete "$SMPROGRAMS\Desk Show.lnk"
  Delete "$DESKTOP\Desk Write.lnk"
  Delete "$DESKTOP\Desk Grid.lnk"
  Delete "$DESKTOP\Desk Show.lnk"
  ; An upgrade runs this too: keep the entries then, so a default the user picked stays.
  ${ifNot} ${isUpdated}
    !insertmacro deskNoOpenWith "docx"
    !insertmacro deskNoOpenWith "xlsx"
    !insertmacro deskNoOpenWith "xlsm"
    !insertmacro deskNoOpenWith "pptx"
    System::Call 'shell32::SHChangeNotify(i ${SHCNE_ASSOCCHANGED}, i 0, p 0, p 0)'
  ${endIf}
!macroend
