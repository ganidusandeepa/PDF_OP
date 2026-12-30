@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  echo Python launcher "py" not found. Install Python 3.8+ first.
  exit /b 1
)
py -m pip install --quiet pyinstaller pywebview
if errorlevel 1 (
  echo Could not install PyInstaller / pywebview.
  exit /b 1
)

py ..\scripts\update_manifest.py build-info --out build_info.json
if errorlevel 1 exit /b 1
py -m PyInstaller --noconfirm --clean --onedir --windowed --name PDFStudio --icon app.ico ^
  --version-file version_app.txt --collect-submodules webview --hidden-import clr --hidden-import tkinter ^
  --add-data "index.html;." --add-data "capture.html;." --add-data "app.ico;." ^
  --add-data "css;css" --add-data "js;js" --add-data "vendor;vendor" --add-data "README.md;." ^
  --add-data "build_info.json;." ^
  app.py
if errorlevel 1 exit /b 1

py -m PyInstaller --noconfirm --clean --onefile --windowed --name PDF-OP --icon app.ico ^
  --version-file version_app.txt --collect-submodules webview --hidden-import clr --hidden-import tkinter ^
  --add-data "index.html;." --add-data "capture.html;." --add-data "app.ico;." ^
  --add-data "css;css" --add-data "js;js" --add-data "vendor;vendor" --add-data "README.md;." ^
  --add-data "build_info.json;." ^
  app.py
if errorlevel 1 exit /b 1

set "MAKENSIS="
where makensis >nul 2>nul && set "MAKENSIS=makensis"
if not defined MAKENSIS if exist "%ProgramFiles(x86)%\NSIS\makensis.exe" set "MAKENSIS=%ProgramFiles(x86)%\NSIS\makensis.exe"
if not defined MAKENSIS if exist "%ProgramFiles%\NSIS\makensis.exe" set "MAKENSIS=%ProgramFiles%\NSIS\makensis.exe"
if not defined MAKENSIS if exist "nsis\makensis.exe" set "MAKENSIS=nsis\makensis.exe"
if defined MAKENSIS (
  "%MAKENSIS%" /V2 installer.nsi
  if errorlevel 1 exit /b 1
  echo Built dist\PDF-OP-Setup.exe [NSIS installer]
) else (
  echo NSIS not found - building the fallback installer with PyInstaller.
  py -m PyInstaller --noconfirm --clean --onefile --windowed --name PDF-OP-Setup --icon app.ico ^
    --version-file version_setup.txt ^
    --add-data "dist\PDF-OP.exe;." --add-data "app.ico;." ^
    installer.py
  if errorlevel 1 exit /b 1
  echo Built dist\PDF-OP-Setup.exe [fallback installer]
)
echo.
echo Built dist\PDF-OP.exe and dist\PDF-OP-Setup.exe
