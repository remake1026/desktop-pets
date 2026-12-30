!define STUDIO_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define STUDIO_APPROVED "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
!define STUDIO_NAME "Line Puppy Studio"

!macro customHeader
  ; Let Windows render the installer at the system DPI instead of bitmap scaling.
  ManifestDPIAware true
  SetFont /LANG=2052 "Microsoft YaHei UI" 9
!macroend

!ifndef BUILD_UNINSTALLER
  !define MUI_DIRECTORYPAGE_TEXT_TOP "点击「安装」即可使用默认位置，或点击「浏览」选择其他磁盘和文件夹。请选用当前用户可写入的位置。"
  Var desktopChoice
  Var loginChoice

  ; A single current-user install avoids a separate scope/elevation page.
  !macro customInstallMode
    StrCpy $isForceCurrentInstall "1"
  !macroend

  !macro customInit
    ${IfNot} ${AtLeastWin10}
      MessageBox MB_ICONSTOP|MB_OK "请使用 Windows 10 或 Windows 11。" /SD IDOK
      Quit
    ${EndIf}
    StrCpy $desktopChoice ${BST_CHECKED}
    StrCpy $loginChoice ${BST_UNCHECKED}
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${If} $0 != ""
      ${IfNot} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
        ${IfNot} ${FileExists} "$DESKTOP\线条小狗控制台.lnk"
          StrCpy $desktopChoice ${BST_UNCHECKED}
        ${EndIf}
      ${EndIf}
      ReadRegStr $1 HKCU "${STUDIO_RUN_KEY}" "${STUDIO_NAME}"
      ${If} $1 == '$\"$0\${APP_EXECUTABLE_FILENAME}$\" --background'
      ${OrIf} $1 == '$\"$0\${APP_EXECUTABLE_FILENAME}$\"'
        StrCpy $loginChoice ${BST_CHECKED}
      ${EndIf}
    ${EndIf}
    ${If} ${isNoDesktopShortcut}
      StrCpy $desktopChoice ${BST_UNCHECKED}
    ${EndIf}
  !macroend

  !macro customFinishPage
    Var studioDesktopBox
    Var studioLoginBox
    Var studioOpenBox
    Page custom StudioFinishShow StudioFinishLeave

    Function StudioFinishShow
      !insertmacro MUI_HEADER_TEXT "线条小狗已安装" "选择启动方式，点击「完成」保存。"
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}
      ${NSD_CreateLabel} 0 4u 100% 28u "安装位置：$INSTDIR"
      Pop $0
      ${NSD_CreateCheckbox} 0 38u 100% 15u "创建桌面快捷方式"
      Pop $studioDesktopBox
      ${NSD_SetState} $studioDesktopBox $desktopChoice
      ${NSD_CreateCheckbox} 0 61u 100% 15u "开机自启（登录 Windows 后在后台运行）"
      Pop $studioLoginBox
      ${NSD_SetState} $studioLoginBox $loginChoice
      ${NSD_CreateCheckbox} 0 84u 100% 15u "立即打开线条小狗控制台"
      Pop $studioOpenBox
      ${NSD_Check} $studioOpenBox
      ${NSD_CreateLabel} 0 111u 100% 25u "以后也可以从开始菜单打开控制台，在「通用设置」中调整开机自启。"
      Pop $0
      GetDlgItem $0 $HWNDPARENT 1
      ${NSD_SetText} $0 "完成"
      nsDialogs::Show
    FunctionEnd

    Function StudioFinishLeave
      ${NSD_GetState} $studioDesktopBox $desktopChoice
      ${NSD_GetState} $studioLoginBox $loginChoice
      Call StudioApplyChoices
      ${NSD_GetState} $studioOpenBox $0
      ${If} $0 == ${BST_CHECKED}
        ${StdUtils.ExecShellAsUser} $0 "$appExe" "open" ""
      ${EndIf}
    FunctionEnd

    Function StudioApplyChoices
      ${If} $desktopChoice == ${BST_CHECKED}
        ClearErrors
        SetOutPath "$INSTDIR"
        CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 SW_SHOWNORMAL "" "线条小狗"
        ${If} ${Errors}
          MessageBox MB_ICONEXCLAMATION|MB_OK "未能创建桌面快捷方式，请从开始菜单打开控制台。" /SD IDOK
        ${Else}
          WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
          Delete "$DESKTOP\线条小狗控制台.lnk"
        ${EndIf}
      ${Else}
        Delete "$newDesktopLink"
        Delete "$DESKTOP\线条小狗控制台.lnk"
      ${EndIf}
      ${If} $loginChoice == ${BST_CHECKED}
        ClearErrors
        WriteRegStr HKCU "${STUDIO_RUN_KEY}" "${STUDIO_NAME}" '$\"$appExe$\" --background'
        ${If} ${Errors}
          MessageBox MB_ICONEXCLAMATION|MB_OK "未能保存开机自启，请在通用设置中重试。" /SD IDOK
        ${ElseIfNot} ${Silent}
          DeleteRegValue HKCU "${STUDIO_APPROVED}" "${STUDIO_NAME}"
        ${EndIf}
      ${Else}
        DeleteRegValue HKCU "${STUDIO_RUN_KEY}" "${STUDIO_NAME}"
        DeleteRegValue HKCU "${STUDIO_APPROVED}" "${STUDIO_NAME}"
      ${EndIf}
      ClearErrors
    FunctionEnd
  !macroend

  !macro customInstall
    ${If} ${Silent}
      Call StudioApplyChoices
    ${EndIf}
  !macroend
!endif

!macro customUnInstall
  ${IfNot} ${isKeepShortcuts}
    Delete "$oldDesktopLink"
  ${EndIf}
  ${IfNot} ${isUpdated}
    ReadRegStr $0 HKCU "${STUDIO_RUN_KEY}" "${STUDIO_NAME}"
    ${If} $0 == '$\"$INSTDIR\${APP_EXECUTABLE_FILENAME}$\" --background'
    ${OrIf} $0 == '$\"$INSTDIR\${APP_EXECUTABLE_FILENAME}$\"'
      DeleteRegValue HKCU "${STUDIO_RUN_KEY}" "${STUDIO_NAME}"
      DeleteRegValue HKCU "${STUDIO_APPROVED}" "${STUDIO_NAME}"
    ${EndIf}
  ${EndIf}
!macroend
