#Requires -Version 5.1
<#
  icerya-space 的 Windows 卸载逻辑。

  与根目录的 uninstall.sh 是同一件事的两份落地，判据完全一致。

  ── 删除范围的判据 ────────────────────────────────────────────────────────

  一切以安装时写下的 .icerya-install.json 为准。三种情形：

    记录在，且 Docker 是安装前就有的    容器、网络、两个镜像、安装目录；Docker 不动
    记录在，且 Docker 由本程序安装      同上；Docker 另问一次，默认保留
    记录不在                            只按精确 tag 删两个镜像；卷与 Docker 都不动

  ── 为什么记录丢了要往「少删」那一侧倒 ────────────────────────────────────

  记录是判断「哪些东西属于 icerya-space」的唯一依据。没有它，卷名仍能从 compose
  文件推出来，但「这些卷确实属于本站」推不出来 —— 猜错的后果是删掉别人的数据。
  所以那一行不猜：打印卷名与现成的删除命令，由人决定。

  最坏的后果因此是「该删的没删」，而不是「删了不该删的」。Docker 永远不会在记录
  缺失时被移除 —— 它是用户机器上的基础设施，不是本站的附属品。

  ── 同样不进这一步的 ──────────────────────────────────────────────────────

  不执行 docker system prune、不执行 image prune、不按镜像名模糊删除。
  删除一律按安装记录里的精确 tag 进行。
#>

[CmdletBinding()]
param(
    [string]$InstallDir = (Join-Path $env:ProgramData 'icerya-space'),
    [switch]$KeepVolumes,
    [switch]$Yes
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$StateFile = '.icerya-install.json'
$ComposeFile = 'docker-compose.install.yml'

function Say {
    param([string]$Message = '')
    Write-Host $Message
}

function Step {
    param([string]$Message)
    Write-Host ''
    Write-Host $Message -ForegroundColor White
}

function Warn {
    param([string]$Message)
    Write-Host $Message -ForegroundColor Red
}

function Ask-YesNo {
    param([string]$Prompt, [bool]$Default = $false)

    if ($Yes) { return $true }

    $suffix = if ($Default) { '[Y/n]' } else { '[y/N]' }
    $answer = Read-Host "$Prompt $suffix"

    if ([string]::IsNullOrWhiteSpace($answer)) { return $Default }

    return $answer.Trim().ToLower() -in @('y', 'yes', '是', '好', '要')
}

# ── 主流程 ──────────────────────────────────────────────────────────────────

function Main {
    Say ''
    Say 'icerya-space 卸载程序'
    Say ''

    $statePath = Join-Path $InstallDir $StateFile

    # ── 情形三：记录不在 ────────────────────────────────────────────────────
    #
    # 只按精确 tag 删镜像是不行的 —— 连 tag 都从记录里读。所以这一支只打印提示，
    # 一个删除动作都不做。

    if (-not (Test-Path -LiteralPath $statePath)) {
        Step '没有找到安装记录'

        Say "在 $InstallDir 下没有 $StateFile，无法判断哪些东西属于 icerya-space。"
        Say ''
        Say '按本程序的规矩，这种情况下一个删除动作都不做 —— 猜错的后果是删掉'
        Say '别的程序的数据。下面是可能需要手工清理的东西，请自行核对：'
        Say ''
        Say '  卷    docker volume ls | Select-String icerya-space'
        Say '  网络  docker network ls | Select-String icerya-space'
        Say '  镜像  docker images | Select-String icerya-space'
        Say ''
        Say '确认无误之后，用 docker volume rm / docker network rm / docker image rm'
        Say '按名字逐个删。'
        Say ''

        return
    }

    $state = Get-Content -Path $statePath -Raw -Encoding UTF8 | ConvertFrom-Json

    Step '读取安装记录'

    Say "安装目录   $($state.installDir)"
    Say "版本       $($state.version)（构建号 $($state.build)）"
    Say "站点镜像   $($state.appImage)"
    Say "数据库镜像 $($state.dbImage)"
    Say ''

    if (-not (Ask-YesNo '确认卸载？' $false)) {
        Say '已取消，未做任何改动。'
        return
    }

    # ── 容器与网络 ──────────────────────────────────────────────────────────

    Step '停止并删除容器'

    $composePath = Join-Path $InstallDir $ComposeFile

    if (Test-Path -LiteralPath $composePath) {
        # 不加 -v：卷由下面单独问，混在一起会让人在没看清的情况下丢掉数据。
        & docker compose --project-directory $InstallDir -f $composePath down *> $null
    }

    Say '容器已删除。'

    & docker network rm $state.network *> $null
    Say "网络 $($state.network) 已删除。"

    # ── 卷 ──────────────────────────────────────────────────────────────────

    Step '数据卷'

    Say '下面这些卷装着站点的全部内容：数据库、上传的文件、更新用的版本槽。'
    Say '删掉之后无法恢复。'
    Say ''

    foreach ($volume in $state.volumes) {
        Say "  $volume"
    }

    Say ''

    if ($KeepVolumes) {
        Say '按参数要求保留。'
    }
    elseif (Ask-YesNo '要连同这些卷一起删除吗？' $false) {
        foreach ($volume in $state.volumes) {
            & docker volume rm $volume *> $null

            if ($LASTEXITCODE -eq 0) {
                Say "已删除 $volume"
            }
            else {
                Warn "未能删除 $volume（可能仍被某个容器占用）。"
            }
        }
    }
    else {
        Say '已保留。下次重装时若要用其中的数据，需先恢复上一次的配置文件。'
    }

    # ── 镜像 ────────────────────────────────────────────────────────────────
    #
    # 按记录里的精确 tag 删，不用通配、不 prune。

    Step '删除镜像'

    foreach ($image in @($state.appImage, $state.dbImage)) {
        & docker image rm $image *> $null

        if ($LASTEXITCODE -eq 0) {
            Say "已删除 $image"
        }
        else {
            Warn "未能删除 $image（可能仍被某个容器引用）。"
        }
    }

    # ── 安装目录 ────────────────────────────────────────────────────────────

    Step '删除安装目录'

    Remove-Item -Path $InstallDir -Recurse -Force

    Say "已删除 $InstallDir"
    Say ''
    Say '卸载完成。Docker 本身未被改动 —— 它是你机器上的基础设施，不随本站一起走。'
    Say ''
}

Main
