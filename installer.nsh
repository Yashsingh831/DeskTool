; Extra Start Menu and Desktop shortcuts so Write, Grid and Show each look like their own program.
!macro customInstall
  CreateShortCut "$SMPROGRAMS\Desk Write.lnk" "$INSTDIR\Desk.exe" "--open=write" "$INSTDIR\resources\icons\write.ico" 0
  CreateShortCut "$SMPROGRAMS\Desk Grid.lnk" "$INSTDIR\Desk.exe" "--open=grid" "$INSTDIR\resources\icons\grid.ico" 0
  CreateShortCut "$SMPROGRAMS\Desk Show.lnk" "$INSTDIR\Desk.exe" "--open=show" "$INSTDIR\resources\icons\show.ico" 0
  CreateShortCut "$DESKTOP\Desk Write.lnk" "$INSTDIR\Desk.exe" "--open=write" "$INSTDIR\resources\icons\write.ico" 0
  CreateShortCut "$DESKTOP\Desk Grid.lnk" "$INSTDIR\Desk.exe" "--open=grid" "$INSTDIR\resources\icons\grid.ico" 0
  CreateShortCut "$DESKTOP\Desk Show.lnk" "$INSTDIR\Desk.exe" "--open=show" "$INSTDIR\resources\icons\show.ico" 0
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\Desk Write.lnk"
  Delete "$SMPROGRAMS\Desk Grid.lnk"
  Delete "$SMPROGRAMS\Desk Show.lnk"
  Delete "$DESKTOP\Desk Write.lnk"
  Delete "$DESKTOP\Desk Grid.lnk"
  Delete "$DESKTOP\Desk Show.lnk"
!macroend
