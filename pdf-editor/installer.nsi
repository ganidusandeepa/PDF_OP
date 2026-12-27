; PDF Studio installer (NSIS / Modern UI 2)
; Per-user install: %LOCALAPPDATA%\Programs\PDF Studio
; Build: makensis installer.nsi   (expects dist\PDFStudio.exe to exist)

Unicode True
RequestExecutionLevel user
ManifestDPIAware true

!define APP_NAME "PDF Studio"
!define APP_VERSION "1.0.0"
!define APP_EXE "PDF Studio.exe"
!define UNINSTALLER "Uninstall PDF Studio.exe"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PDFStudio"

Name "${APP_NAME}"
Caption "${APP_NAME} Setup"
BrandingText "${APP_NAME} ${APP_VERSION} Setup"
OutFile "dist\PDFStudio-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "Software\PDFStudio" "InstallDir"
Icon "app.ico"
UninstallIcon "app.ico"
ShowInstDetails show
ShowUninstDetails show
SetCompressor /SOLID lzma

VIProductVersion "1.0.0.0"
VIAddVersionKey /LANG=1033 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=1033 "FileDescription" "${APP_NAME} Setup"
VIAddVersionKey /LANG=1033 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "CompanyName" "${APP_NAME}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "${APP_NAME}"
VIAddVersionKey /LANG=1033 "OriginalFilename" "PDFStudio-Setup.exe"

!include "MUI2.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "app.ico"
!define MUI_UNICON "app.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEFINISHPAGE_BITMAP "installer-assets\welcome.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "installer-assets\header.bmp"
!define MUI_HEADERIMAGE_RIGHT

!define MUI_WELCOMEPAGE_TITLE "Welcome to the ${APP_NAME} Setup Wizard"
!define MUI_WELCOMEPAGE_TEXT "This wizard will guide you through the installation of ${APP_NAME} ${APP_VERSION}.$\r$\n$\r$\n${APP_NAME} is a complete PDF editor: view, edit text and images, annotate, create, convert, compress, OCR, fill forms and e-sign, all running locally on your computer.$\r$\n$\r$\nClick Next to continue."

!define MUI_DIRECTORYPAGE_TEXT_TOP "Setup will install ${APP_NAME} into the following folder.$\r$\n$\r$\nTo install in a different folder, click Browse and select another folder. Click Next to continue."
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "Destination Folder"

!define MUI_COMPONENTSPAGE_TEXT_TOP "Select the shortcuts you want Setup to create, then click Next."
!define MUI_COMPONENTSPAGE_TEXT_DESCRIPTION_TITLE "Description"

!define MUI_FINISHPAGE_TITLE "Completing the ${APP_NAME} Setup Wizard"
!define MUI_FINISHPAGE_TEXT "${APP_NAME} ${APP_VERSION} has been installed on your computer.$\r$\n$\r$\nClick Finish to close this wizard."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch ${APP_NAME}"

!define MUI_UNCONFIRMPAGE_TEXT_TOP "Uninstall ${APP_NAME}"
!define MUI_UNCONFIRMPAGE_TEXT_LOCATION "Remove ${APP_NAME} from your computer."

!define MUI_UNFINISHPAGE_TITLE "Completing the ${APP_NAME} Uninstall Wizard"
!define MUI_UNFINISHPAGE_TEXT "${APP_NAME} has been removed from your computer."

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "English"

Function .onInit
  SetShellVarContext current
FunctionEnd

Function un.onInit
  SetShellVarContext current
FunctionEnd

Section "${APP_NAME}" SecApp
  SectionIn RO
  SetOutPath "$INSTDIR"
  SetOverwrite on

  StrCpy $0 "$INSTDIR" 1 -1
  StrCmp $0 "\" bad_install_dir
  IfFileExists "$INSTDIR\installed.flag" install_ok
  IfFileExists "$INSTDIR\PDFStudio.exe" install_ok
  IfFileExists "$INSTDIR\_internal\*.*" foreign_install_dir
  Goto install_ok
bad_install_dir:
  MessageBox MB_OK|MB_ICONSTOP "Please choose a folder for ${APP_NAME}, not a drive root."
  Abort
foreign_install_dir:
  MessageBox MB_OK|MB_ICONSTOP "The selected folder already contains an '_internal' folder that does not belong to ${APP_NAME}. Choose a different folder."
  Abort
install_ok:

  DetailPrint "Closing any running ${APP_NAME}..."
  nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /IM "${APP_EXE}" /F'
  Sleep 300

  DetailPrint "Copying ${APP_NAME}..."
  Delete "$INSTDIR\${APP_EXE}"
  RMDir /r "$INSTDIR\_internal"
  File /r "dist\PDFStudio\*.*"
  Rename "$INSTDIR\PDFStudio.exe" "$INSTDIR\${APP_EXE}"
  IfErrors rename_failed
  Goto rename_ok
rename_failed:
  MessageBox MB_OK|MB_ICONSTOP "Could not replace ${APP_EXE}. Close ${APP_NAME} and run Setup again."
  Abort
rename_ok:
  File "README.md"

  FileOpen $0 "$INSTDIR\installed.flag" w
  FileWrite $0 "${APP_VERSION}"
  FileClose $0

  DetailPrint "Writing uninstaller..."
  WriteUninstaller "$INSTDIR\${UNINSTALLER}"

  DetailPrint "Registering ${APP_NAME}..."
  WriteRegStr HKCU "Software\PDFStudio" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\${UNINSTALLER}"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\${UNINSTALLER}" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" "$0"

  DetailPrint "Registering PDF file association..."
  WriteRegStr HKCU "Software\Classes\PDFStudio.pdf" "" "PDF Document"
  WriteRegStr HKCU "Software\Classes\PDFStudio.pdf" "FriendlyTypeName" "PDF Document"
  WriteRegStr HKCU "Software\Classes\PDFStudio.pdf\DefaultIcon" "" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKCU "Software\Classes\PDFStudio.pdf\shell\open\command" "" '"$INSTDIR\${APP_EXE}" "%1"'
  WriteRegStr HKCU "Software\PDFStudio\Capabilities" "ApplicationName" "${APP_NAME}"
  WriteRegStr HKCU "Software\PDFStudio\Capabilities" "ApplicationDescription" "${APP_NAME} — PDF editor, OCR, converter and e-sign"
  WriteRegStr HKCU "Software\PDFStudio\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKCU "Software\PDFStudio\Capabilities\FileAssociations" ".pdf" "PDFStudio.pdf"
  WriteRegStr HKCU "Software\RegisteredApplications" "PDFStudio" "Software\PDFStudio\Capabilities"
  WriteRegStr HKCU "Software\Classes\.pdf\OpenWithProgids" "PDFStudio.pdf" ""
SectionEnd

Section "Desktop shortcut" SecDesktop
  DetailPrint "Creating Desktop shortcut..."
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
SectionEnd

Section "Start Menu shortcut" SecStartMenu
  DetailPrint "Creating Start Menu shortcuts..."
  CreateShortcut "$SMPROGRAMS\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortcut "$SMPROGRAMS\Uninstall ${APP_NAME}.lnk" "$INSTDIR\${UNINSTALLER}" "" "$INSTDIR\${UNINSTALLER}" 0
SectionEnd

LangString DESC_SecApp ${LANG_ENGLISH} "${APP_NAME} application files."
LangString DESC_SecDesktop ${LANG_ENGLISH} "Create a ${APP_NAME} shortcut on the Desktop."
LangString DESC_SecStartMenu ${LANG_ENGLISH} "Create ${APP_NAME} shortcuts in the Start Menu."

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecApp} $(DESC_SecApp)
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} $(DESC_SecDesktop)
  !insertmacro MUI_DESCRIPTION_TEXT ${SecStartMenu} $(DESC_SecStartMenu)
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  DetailPrint "Closing ${APP_NAME}..."
  nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /IM "${APP_EXE}" /F'
  Sleep 300

  IfSilent skip_data_ask
  MessageBox MB_YESNO|MB_ICONQUESTION "Do you also want to remove your ${APP_NAME} data?$\r$\n$\r$\nThis deletes shared reviews, e-signature requests, phone captures and settings in:$\r$\n$LOCALAPPDATA\PDFStudio" IDNO skip_data_ask
  DetailPrint "Removing ${APP_NAME} data..."
  RMDir /r "$LOCALAPPDATA\PDFStudio"
skip_data_ask:

  DetailPrint "Removing shortcuts..."
  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\Uninstall ${APP_NAME}.lnk"

  DetailPrint "Removing application files..."
  IfFileExists "$INSTDIR\installed.flag" uninstall_internal
  IfFileExists "$INSTDIR\${APP_EXE}" uninstall_internal
  Goto skip_internal
uninstall_internal:
  RMDir /r "$INSTDIR\_internal"
skip_internal:
  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\PDFStudio.exe"
  Delete "$INSTDIR\installed.flag"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\${UNINSTALLER}"
  RMDir "$INSTDIR"

  DetailPrint "Removing registry entries..."
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "Software\PDFStudio"
  DeleteRegKey HKCU "Software\Classes\PDFStudio.pdf"
  DeleteRegValue HKCU "Software\RegisteredApplications" "PDFStudio"
  DeleteRegValue HKCU "Software\Classes\.pdf\OpenWithProgids" "PDFStudio.pdf"
SectionEnd
