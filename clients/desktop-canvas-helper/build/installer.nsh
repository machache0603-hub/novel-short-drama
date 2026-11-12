; Included by electron-builder 26.0.12 for both install and uninstall.
; Keep the stock application GUID, shortcuts, and directory UI. Stock uninstall
; removes the installation directory recursively, so only a dedicated empty or
; previously registered application directory may become the install target.
; Never force-close a writer or touch its AppData directory.

!define MCH_INSTALL_MARKER ".mojian-canvas-helper-install.ini"

; NSIS GetFullPathName can return an empty string for a not-yet-created folder.
; Windows' lexical normalization works before installation creates that folder.
; Outputs here are $INSTDIR/$Rn, never $0/$1 which this helper preserves.
!macro MCH_CANONICAL_PATH INPUT OUTPUT
  Push $0
  Push $1
  System::Call 'kernel32::GetFullPathNameW(w "${INPUT}", i ${NSIS_MAX_STRLEN}, w .r0, p 0)i.r1'
  ${If} $1 == 0
  ${OrIf} $1 >= ${NSIS_MAX_STRLEN}
    MessageBox MB_OK|MB_ICONEXCLAMATION "无法确认安装目录，请选择有效的本机文件夹后重试。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  StrCpy ${OUTPUT} "$0"
  Pop $1
  Pop $0
  ClearErrors
!macroend

!macro MCH_REJECT_ALL_USERS
  Push $R0
  Push $R1
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/allusers" $R1
  ${IfNot} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "此安装包仅安装或卸载当前 Windows 用户的画布协议辅助程序。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  Pop $R1
  Pop $R0
  ; A missing optional command-line switch is not an installer failure.
  ClearErrors
!macroend

!macro customInit
  !insertmacro MCH_REJECT_ALL_USERS
!macroend

!macro customUnInit
  !insertmacro MCH_REJECT_ALL_USERS
  Push $R0
  Push $R1
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--delete-app-data" $R1
  ${IfNot} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "卸载保留本机网页会话和任务数据，不支持删除应用数据的参数。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  Pop $R1
  Pop $R0
  ClearErrors
!macroend

!macro customInstallMode
  StrCpy $isForceMachineInstall "0"
  StrCpy $isForceCurrentInstall "1"
!macroend

; An arbitrary directory containing an EXE is not proof of our installation.
; Require our marker plus this application's current-user registration.
!macro MCH_REQUIRE_OWNED_DIRECTORY
  ReadINIStr $R2 "$INSTDIR\${MCH_INSTALL_MARKER}" "Application" "AppId"
  ReadRegStr $R3 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  !insertmacro MCH_CANONICAL_PATH "$R3" $R4
  ${If} $R2 != "${APP_ID}"
  ${OrIf} $R3 == ""
  ${OrIf} $R4 != "$INSTDIR"
    MessageBox MB_OK|MB_ICONEXCLAMATION "此目录不是本程序已登记的安装目录。请选择空目录安装，或从 Windows 应用列表卸载原安装。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  ${IfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${OrIfNot} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
    MessageBox MB_OK|MB_ICONEXCLAMATION "原安装文件不完整。请选择新的空目录安装，现有目录和用户数据保持。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

; This replaces CHECK_APP_RUNNING's stock close/kill loop, including --updated.
; nsProcess is already included by allowOnlyOneInstallerInstance.nsh in v26.
; Only 603 proves that no process matched; any query failure aborts safely.
!macro customCheckAppRunning
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  !insertmacro MCH_CANONICAL_PATH "$INSTDIR" $INSTDIR
  ${GetRoot} "$INSTDIR" $R0
  ${If} $INSTDIR == "$R0"
  ${OrIf} $INSTDIR == "$R0\"
    MessageBox MB_OK|MB_ICONEXCLAMATION "请选择本程序专用的安装文件夹，不能使用磁盘根目录。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  !insertmacro MCH_CANONICAL_PATH "$APPDATA\MojianCanvasHelper" $R0
  ${If} $INSTDIR == "$R0"
    MessageBox MB_OK|MB_ICONEXCLAMATION "安装目录不能使用本程序的会话和任务数据目录。请选择其他空文件夹。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  !ifdef BUILD_UNINSTALLER
    !insertmacro MCH_REQUIRE_OWNED_DIRECTORY
  !else
    StrCpy $R2 "0"
    ClearErrors
    FindFirst $R0 $R1 "$INSTDIR\*"
    ${IfNot} ${Errors}
      ${Do}
        ${If} $R1 != "."
        ${AndIf} $R1 != ".."
        ${AndIf} $R1 != ""
          StrCpy $R2 "1"
          ${ExitDo}
        ${EndIf}
        ClearErrors
        FindNext $R0 $R1
        ${If} ${Errors}
          ${ExitDo}
        ${EndIf}
      ${Loop}
      FindClose $R0
    ${EndIf}
    ${If} $R2 == "1"
      !insertmacro MCH_REQUIRE_OWNED_DIRECTORY
    ${EndIf}
  !endif
  ; FindFirst on a new directory is an expected miss. Do not leak its error
  ; flag into the stock installer's subsequent plugin/extraction operations.
  ClearErrors
  ; In-app updates launch the installer immediately before quitting. Allow the
  ; parent and its Chromium children a bounded interval to exit by themselves.
  StrCpy $R1 0
  ${Do}
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
    ${If} $R0 != 0
      ${ExitDo}
    ${EndIf}
    IntOp $R1 $R1 + 1
    ${If} $R1 >= 20
      ${ExitDo}
    ${EndIf}
    Sleep 250
  ${Loop}
  ${If} $R0 == 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "请先关闭画布协议辅助程序，再重新运行安装或卸载。请勿在视频任务处理中关闭程序。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${ElseIf} $R0 != 603
    MessageBox MB_OK|MB_ICONEXCLAMATION "无法确认画布协议辅助程序是否已退出，已停止安装或卸载。请关闭程序后重试。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
  ClearErrors
!macroend

!macro customInstall
  ClearErrors
  WriteINIStr "$INSTDIR\${MCH_INSTALL_MARKER}" "Application" "AppId" "${APP_ID}"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "无法保存本程序的安装目录标记，请检查安装位置后重试。" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend
