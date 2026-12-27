; icerya-space 的 Windows 安装程序外壳。
;
; 它只负责界面与解包，真正的安装动作在 install.ps1 里 —— 两份东西分开是因为
; NSIS 的脚本能力弱，写条件与错误处理都吃力，而那些逻辑要与 install.sh 一一对齐。
;
; 构建：
;   makensis /DVERSION=0.20.10 /DBUILD=98 /DOUTFILE=ICSPACE-IMG_....exe installer.nsi
; 由 scripts/build-install-exe.mjs 调用，参数从那里传。

Unicode true

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

; ── 由构建脚本传入 ──────────────────────────────────────────────────────────

!ifndef VERSION
  !define VERSION "0.0.0"
!endif

!ifndef BUILD
  !define BUILD "0"
!endif

!ifndef STAGE_DIR
  !define STAGE_DIR "stage"
!endif

!ifndef OUTFILE
  !define OUTFILE "ICSPACE-IMG_unknown.exe"
!endif

; ── 基本信息 ────────────────────────────────────────────────────────────────

Name "Omini Space"
Caption "Omini Space 安装程序"
OutFile "${OUTFILE}"
; ── 默认安装目录 ────────────────────────────────────────────────────────────
;
; NSIS 没有 $PROGRAMDATA，也没有 $COMMONAPPDATA —— 这两个名字都不存在，写上去
; makensis 只会警告一句「unknown variable」然后当空值用，装出来的路径就跑了偏。
;
; 拿 C:\ProgramData 的正路是 SetShellVarContext all：它把 $APPDATA 从「当前用户的
; Roaming」切到「所有用户的 AppData」，也就是 ProgramData。而这条指令只能在
; Section 或 Function 里用，所以目录放在 .onInit 里设，不用 InstallDir 指令。
;
; 选 ProgramData 而不是 Program Files，是因为安装目录里要放 .env（含数据库口令与
; 主密钥）和安装记录，两者都要可写。与 install.ps1 的默认值一致。
;
; 已经装过的机器沿用注册表里记下的目录 —— 升级时不该把人家的路径换掉。
RequestExecutionLevel admin
ShowInstDetails show

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Omini Space"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Omini Space 安装程序"
VIAddVersionKey "LegalCopyright" "iCerya"

; ── 界面 ────────────────────────────────────────────────────────────────────

!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_TITLE "Omini Space 安装完成"
!define MUI_FINISHPAGE_TEXT "站点已经在本机跑起来了。$\r$\n$\r$\n第一次打开会进入初始化向导。"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "打开站点"
!define MUI_FINISHPAGE_RUN_FUNCTION "OpenSite"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"

; ── 初始化：定下默认安装目录 ────────────────────────────────────────────────

Function .onInit
  ; 切到「所有用户」这一档，$APPDATA 才是 C:\ProgramData。
  SetShellVarContext all

  ; 已经装过的机器沿用注册表里记下的目录，升级时不把人家的路径换掉。
  ReadRegStr $0 HKLM "Software\iCeryaSpace" "InstallDir"

  ${If} $0 == ""
    StrCpy $INSTDIR "$APPDATA\icerya-space"
  ${Else}
    StrCpy $INSTDIR $0
  ${EndIf}
FunctionEnd

; ── 安装 ────────────────────────────────────────────────────────────────────

Section "Omini Space" SecMain
  SetOutPath "$INSTDIR"
  SetOverwrite on

  ; 镜像有两三百兆，解包要一会儿 —— 不写这一句的话进度条会长时间不动。
  DetailPrint "正在释放文件（镜像较大，需要一点时间）…"
  File /r "${STAGE_DIR}\*.*"

  ; 安装目录里放一份卸载脚本，控制面板的「卸载」直接调它。
  WriteUninstaller "$INSTDIR\uninstall.exe"

  ; ── 检查 Docker ──────────────────────────────────────────────────────────
  ;
  ; 只做「在不在、连不连得上」的判断，不在这里装 Docker Desktop —— 那是一整套
  ; 独立安装程序，嵌进来会把本安装程序的体积与失败面都放大。没有就引导去下载。

  DetailPrint "检查 Docker Desktop…"

  ; ⚠️ NSIS 会在字符串里展开 $，所以 PowerShell 自己的变量要写成 $$ —— 少一个 $，
  ;    makensis 会把它当成 NSIS 变量取空值，而脚本照编译不误（只在警告里提一句），
  ;    症状是那句检查永远得到空结果。
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -Command "if (Get-Command docker -ErrorAction SilentlyContinue) { docker info *> $$null; if ($$LASTEXITCODE -eq 0) { exit 0 } else { exit 2 } } else { exit 1 }"'
  Pop $0

  ${If} $0 == "1"
    MessageBox MB_OK|MB_ICONEXCLAMATION "本程序把站点跑在容器里，需要先安装 Docker Desktop。$\r$\n$\r$\n接下来会打开下载页；装好并启动它之后，请重新运行本安装程序。"
    ExecShell "open" "https://www.docker.com/products/docker-desktop/"
    Abort "需要先安装 Docker Desktop。"
  ${ElseIf} $0 == "2"
    MessageBox MB_OK|MB_ICONEXCLAMATION "找到了 Docker，但它没有在运行。$\r$\n$\r$\n请启动 Docker Desktop（任务栏的鲸鱼图标变成静止状态），然后重新运行本安装程序。"
    Abort "Docker Desktop 未启动。"
  ${EndIf}

  DetailPrint "Docker 就绪，开始安装…"

  ; ── 跑安装逻辑 ───────────────────────────────────────────────────────────
  ;
  ; ExecToLog 把 powershell 的输出逐行送进详情区，用户能看见走到哪一步了。
  ; 失败时 $0 是退出码，install.ps1 里每一种失败都会 Die（exit 1）。

  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\install.ps1" -InstallDir "$INSTDIR"'
  Pop $0

  ${If} $0 != "0"
    MessageBox MB_OK|MB_ICONSTOP "安装没有完成（退出码 $0）。$\r$\n$\r$\n上面的日志里写了卡在哪一步。修好之后可以重新运行本安装程序，已完成的步骤会跳过。"
    Abort "安装失败。"
  ${EndIf}

  ; ── 快捷方式 ─────────────────────────────────────────────────────────────

  ; 图标先不引：仓库里还没有 .ico，NSIS 用系统默认图标即可。
  ; 有了图标之后给这几处补上第四个参数（"$INSTDIR\icon.ico"），并在构建脚本里
  ; 把它拷进 stage。
  CreateDirectory "$SMPROGRAMS\Omini Space"
  CreateShortcut "$SMPROGRAMS\Omini Space\Omini Space.lnk" "$INSTDIR\open-site.cmd"
  CreateShortcut "$SMPROGRAMS\Omini Space\卸载 Omini Space.lnk" "$INSTDIR\uninstall.exe"
  CreateShortcut "$DESKTOP\Omini Space.lnk" "$INSTDIR\open-site.cmd"

  ; ── 卸载信息 ─────────────────────────────────────────────────────────────

  WriteRegStr HKLM "Software\iCeryaSpace" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "Software\iCeryaSpace" "Version" "${VERSION}"

  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\iCeryaSpace" "DisplayName" "Omini Space"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\iCeryaSpace" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\iCeryaSpace" "Publisher" "iCerya"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\iCeryaSpace" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\iCeryaSpace" "NoModify" 1
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\iCeryaSpace" "NoRepair" 1

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\iCeryaSpace" "EstimatedSize" "$0"
SectionEnd

; ── 完成页的「打开站点」 ────────────────────────────────────────────────────

Function OpenSite
  ExecShell "open" "$INSTDIR\open-site.cmd"
FunctionEnd

; ── 卸载 ────────────────────────────────────────────────────────────────────

Section "Uninstall"
  ; 真正的删除范围由 uninstall.ps1 按安装记录判定 —— 这里不重复一套判据。
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\uninstall.ps1" -InstallDir "$INSTDIR"'
  Pop $0

  ${If} $0 != "0"
    MessageBox MB_OK|MB_ICONSTOP "卸载没有完成（退出码 $0）。详情见上面的日志，也可以直接运行 $INSTDIR\uninstall.ps1。"
    Abort "卸载失败。"
  ${EndIf}

  Delete "$SMPROGRAMS\Omini Space\Omini Space.lnk"
  Delete "$SMPROGRAMS\Omini Space\卸载 Omini Space.lnk"
  RMDir "$SMPROGRAMS\Omini Space"
  Delete "$DESKTOP\Omini Space.lnk"

  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\iCeryaSpace"
  DeleteRegKey HKLM "Software\iCeryaSpace"

  SetOutPath $TEMP
SectionEnd
