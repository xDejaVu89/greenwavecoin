@echo off
REM FolkCompute Worker — Windows Build Script
REM Run this on a Windows machine to build the .exe

echo ============================================
echo  FolkCompute Worker — Windows Build
echo ============================================
echo.

REM Check Python
python --version >nul 2>&1
if errorlevel 1 (
    echo ERROR: Python not found. Install Python 3.10+ from python.org
    pause
    exit /b 1
)

echo Installing build dependencies...
pip install pyinstaller requests numpy

echo.
echo Building FolkCompute-Worker.exe ...
pyinstaller flkc_worker.spec --clean

if exist "dist\FolkCompute-Worker.exe" (
    echo.
    echo ============================================
    echo  SUCCESS! Built: dist\FolkCompute-Worker.exe
    echo ============================================
    echo.
    echo Upload dist\FolkCompute-Worker.exe to GitHub Releases.
) else (
    echo.
    echo ERROR: Build failed. Check output above.
)

pause
