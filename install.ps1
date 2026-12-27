#Requires -Version 5.1
<#
  icerya-space 的 Windows 安装逻辑。

  它与根目录的 install.sh 是同一件事的两份落地：步骤、顺序、判据都对齐，
  只有调用的外部命令不同。改一边时记得看另一边。

  ⚠️ **本文件不直接给用户跑。** 它是安装程序（ICSPACE-IMG_*.exe）的内脏：
  NSIS 外壳负责界面与解包，解包之后调本脚本，输出回显在安装页面的日志区。

  用法（调试时）：
      powershell -ExecutionPolicy Bypass -File install.ps1 -InstallDir D:\icerya -Port 5500

  ── 顺序上不能动的两处 ────────────────────────────────────────────────────

  一、**迁移与种子夹在「库起来」之后、「应用起来」之前**。应用启动时会断言库的
      结构与代码一致，落后即以退出码 1 结束、容器随后无限重启。
  二、**卷存在而安装记录不存在时必须停下**。Postgres 的 POSTGRES_PASSWORD 只在
      数据目录为空时生效；卷里已有数据时，新口令被忽略，症状却出现在三步之后的
      迁移那一步，报 password authentication failed，离真正的原因很远。删卷会
      带走站点的全部内容，所以不猜、不擅自删，把两条路写给用户选。
#>

[CmdletBinding()]
param(
    [string]$InstallDir = (Join-Path $env:ProgramData 'icerya-space'),
    [int]$Port = 5500
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$BundleDir = $PSScriptRoot
$ComposeFile = 'docker-compose.install.yml'
# 与 install.sh 用同一个名字：卸载脚本靠它判断「哪些东西属于本站」，
# 两个平台各写一个名字的话，在一边装、另一边卸就认不出来。
$StateFile = '.icerya-install.json'

# ── 输出 ────────────────────────────────────────────────────────────────────

function Say {
    param([string]$Message = '')
    Write-Host $Message
}

function Step {
    param([string]$Message)
    Write-Host ''
    Write-Host $Message -ForegroundColor White
}

function Note {
    param([string]$Message)
    Write-Host $Message -ForegroundColor DarkGray
}

function Warn {
    param([string]$Message)
    Write-Host $Message -ForegroundColor Red
}

function Die {
    param([string]$Message)
    Warn $Message
    exit 1
}

# ── 清单 ────────────────────────────────────────────────────────────────────
#
# 与 install.sh 读的是同一份 manifest.env，格式是 KEY=value 而不是 JSON，
# 理由也一样：目标机器上不该要求有 node 或 jq。

function Read-Manifest {
    $path = Join-Path $BundleDir 'manifest.env'

    if (-not (Test-Path -LiteralPath $path)) {
        Die "安装包不完整：找不到 manifest.env。"
    }

    $manifest = @{}

    foreach ($line in Get-Content -Path $path -Encoding UTF8) {
        $trimmed = $line.Trim()

        if ($trimmed -eq '' -or $trimmed.StartsWith('#')) { continue }

        $split = $trimmed.IndexOf('=')

        if ($split -lt 1) { continue }

        $manifest[$trimmed.Substring(0, $split)] = $trimmed.Substring($split + 1)
    }

    foreach ($key in @('APP_IMAGE', 'DB_IMAGE', 'APP_TAR', 'DB_TAR', 'APP_TAR_SHA256', 'DB_TAR_SHA256', 'VERSION', 'BUILD')) {
        if (-not $manifest.ContainsKey($key)) {
            Die "安装包不完整：manifest.env 里缺 $key。"
        }
    }

    return $manifest
}

# ── 前置检查 ────────────────────────────────────────────────────────────────

function Test-Disk {
    $drive = (Get-Item $InstallDir -ErrorAction SilentlyContinue)

    if (-not $drive) {
        $drive = Get-Item ([System.IO.Path]::GetPathRoot($InstallDir))
    }

    $free = (Get-PSDrive -Name $drive.PSDrive.Name).Free
    $freeMb = [math]::Round($free / 1MB)

    if ($freeMb -lt 5120) {
        Die "磁盘可用空间不足（当前 $freeMb MB，至少需要 5 GB）。"
    }

    Say "磁盘可用 $freeMb MB。"
}

function Test-Port {
    param([int]$Number)

    $busy = Get-NetTCPConnection -LocalPort $Number -State Listen -ErrorAction SilentlyContinue

    if ($busy) {
        Die "端口 $Number 已被占用。请关掉占用它的程序，或用 -Port 换一个端口。"
    }

    Say "端口 $Number 空闲。"
}

function Test-KeptDatabase {
    $volume = 'icerya-space-install-db-data'
    $statePath = Join-Path $InstallDir $StateFile

    & docker volume inspect $volume *> $null

    if ($LASTEXITCODE -ne 0) { return }

    if (Test-Path -LiteralPath $statePath) { return }

    Step '检测到已经存在的数据库卷'

    Say "数据卷 $volume 已经存在，而安装目录里没有安装记录。"
    Say "该卷是上一次卸载时选择保留的，其中的数据库仍使用创建时的口令。"
    Say "数据库口令只在数据卷第一次初始化时生效，此后改 .env 不会改变库里的口令。"
    Say ''
    Say '要继续使用其中的数据，先把上一次的配置恢复成 .env，再运行安装程序。'
    Say ''
    Say '要从零开始（会删除站点的全部内容与上传的文件），先执行：'
    Say "  docker volume rm $volume icerya-space-install-uploads icerya-space-install-releases"

    Die '已停止，未做任何改动。'
}

function Find-Docker {
    $command = Get-Command docker -ErrorAction SilentlyContinue

    if (-not $command) {
        return $null
    }

    & docker info *> $null

    if ($LASTEXITCODE -ne 0) {
        Die @"
找到了 docker 命令，但它连不上引擎。

Docker Desktop 可能没有启动。启动它（任务栏的鲸鱼图标变成静止状态），
等它就绪之后重新运行安装程序。
"@
    }

    return $command.Source
}

function Install-Docker {
    Step '需要先安装 Docker Desktop'

    Say '本程序把站点跑在容器里，所以要先有 Docker Desktop。'
    Say '安装完成、启动它之后，重新运行本安装程序即可继续。'
    Say ''

    Start-Process 'https://www.docker.com/products/docker-desktop/'

    Die '已打开下载页。装好并启动 Docker Desktop 之后再运行一次。'
}

# ── 镜像 ────────────────────────────────────────────────────────────────────

function Install-Image {
    param(
        [string]$Archive,
        [string]$Expected,
        [string]$Label
    )

    $path = Join-Path $BundleDir $Archive

    if (-not (Test-Path -LiteralPath $path)) {
        Die "安装包不完整：找不到 $Archive。"
    }

    Say "校验 $Label"

    $actual = (Get-FileHash -Path $path -Algorithm SHA256).Hash.ToLower()

    if ($actual -ne $Expected.ToLower()) {
        Die "$Label 校验失败。文件在传输中损坏，请重新获取安装包。"
    }

    Say "装载 $Label"

    & docker load -i $path *> $null

    if ($LASTEXITCODE -ne 0) {
        Die "$Label 装载失败。"
    }
}

function Install-Images {
    param([hashtable]$Manifest)

    Step '装载镜像'

    Install-Image -Archive $Manifest['APP_TAR'] -Expected $Manifest['APP_TAR_SHA256'] -Label '站点镜像'
    Install-Image -Archive $Manifest['DB_TAR'] -Expected $Manifest['DB_TAR_SHA256'] -Label '数据库镜像'

    foreach ($image in @($Manifest['APP_IMAGE'], $Manifest['DB_IMAGE'])) {
        & docker image inspect $image *> $null

        if ($LASTEXITCODE -ne 0) {
            Die "装载完成但找不到镜像 $image。"
        }
    }

    Say '镜像就绪。'
}

# ── 配置 ────────────────────────────────────────────────────────────────────

function New-RandomPassword {
    # 只用 URL 安全字符：口令要经过 compose 的变量替换、写进容器环境，
    # 出现 $ " ` 之类会引出转义问题，而症状是「口令错误」。
    $alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)

    $chars = for ($i = 0; $i -lt 32; $i++) {
        $alphabet[$bytes[$i] % $alphabet.Length]
    }

    return -join $chars
}

function Get-Timezone {
    # 与 install.sh 的 detect_timezone 对齐：取 IANA 名字，容器里的 Postgres 认这个，
    # 不认 Windows 的「China Standard Time」。
    try {
        $tz = Get-TimeZone
        $iana = $tz.Id

        $map = @{
            'China Standard Time'      = 'Asia/Shanghai'
            'Taipei Standard Time'     = 'Asia/Taipei'
            'Tokyo Standard Time'      = 'Asia/Tokyo'
            'Korea Standard Time'      = 'Asia/Seoul'
            'Singapore Standard Time'  = 'Asia/Singapore'
            'W. Europe Standard Time'  = 'Europe/Berlin'
            'GMT Standard Time'        = 'Europe/London'
            'Eastern Standard Time'    = 'America/New_York'
            'Central Standard Time'    = 'America/Chicago'
            'Pacific Standard Time'    = 'America/Los_Angeles'
            'UTC'                      = 'UTC'
        }

        if ($map.ContainsKey($iana)) {
            return $map[$iana]
        }

        Note "未能把时区「$iana」映射成 IANA 名字，改用 UTC。"
        return 'UTC'
    }
    catch {
        return 'UTC'
    }
}

function New-EnvFile {
    param([hashtable]$Manifest)

    Step '生成配置'

    # keygen 不经过 compose：它不需要数据库，也不该因为 compose 要解析整个文件
    # 而多一个失败面。
    $masterKey = (& docker run --rm $Manifest['APP_IMAGE'] keygen 2>$null | Select-String '^SYSTEM_KEY=').Line

    if ($masterKey) {
        $masterKey = $masterKey.Substring('SYSTEM_KEY='.Length)
    }

    if (-not $masterKey -or -not $masterKey.StartsWith('v1:')) {
        Die '主密钥生成失败。'
    }

    # v1: 之后是 96 字节的 base64url，恰好 128 个字符，合计 131。
    if ($masterKey.Length -ne 131) {
        Die '主密钥长度不符合预期。'
    }

    $password = New-RandomPassword
    $timezone = Get-Timezone

    $lines = @(
        '# icerya-space 站点配置。由安装程序生成。'
        '#'
        '# 数据库口令与主密钥都在这里。换机器时请连同数据卷一起带走：覆盖主密钥会让'
        '# 已经加密的值永久解不开，且不会有任何报错。'
        'POSTGRES_USER=icerya'
        "POSTGRES_PASSWORD=$password"
        'POSTGRES_DB=icerya_space'
        "APP_IMAGE_REF=$($Manifest['APP_IMAGE'])"
        "APP_PORT=$Port"
        "TZ=$timezone"
        "SYSTEM_KEY=$masterKey"
    )

    $envPath = Join-Path $InstallDir '.env'

    # ⚠️ 不能用 Set-Content -Encoding UTF8：Windows PowerShell 5.1 会写 BOM，而带 BOM
    #    的 .env 会让第一行的键名多出三个不可见字节（POSTGRES_USER 变成 ﻿POSTGRES_USER），
    #    值就读不出来 —— 症状是「配置明明写了却没生效」。
    #    用 .NET 的写法显式要求「不写 BOM」。
    [System.IO.File]::WriteAllLines(
        $envPath,
        $lines,
        (New-Object System.Text.UTF8Encoding($false))
    )

    # 只留当前用户与管理员：文件里有库口令与主密钥。
    & icacls $envPath /inheritance:r /grant:r "$($env:USERNAME):(R,W)" 'Administrators:(F)' *> $null

    Say "配置已写入 $envPath"
}

# ── 起站 ────────────────────────────────────────────────────────────────────

function Invoke-Compose {
    param([string[]]$Arguments)

    & docker compose --project-directory $InstallDir -f (Join-Path $InstallDir $ComposeFile) @Arguments

    return $LASTEXITCODE
}

function Start-Database {
    Step '启动数据库'

    if ((Invoke-Compose @('up', '-d', '--wait', 'db')) -ne 0) {
        Die '数据库未能启动。'
    }

    Say '数据库已就绪。'
}

function Invoke-Migrate {
    Step '执行数据库迁移'

    if ((Invoke-Compose @('run', '--rm', '--no-deps', 'app', 'migrate')) -ne 0) {
        Die '数据库迁移失败，站点未启动。'
    }
}

function Invoke-Seed {
    Step '写入初始数据'

    # 站点设置、内置媒体分类、系统分类、示例文章与示例相册。缺了这一节的后果不是
    # 「界面难看」而是功能不可用：媒体分类那几行没了，每次上传都报「媒体分类不存在」，
    # 文件页与照片页直接 404。
    if ((Invoke-Compose @('run', '--rm', '--no-deps', 'app', 'seed')) -ne 0) {
        Die '初始数据写入失败，站点未启动。'
    }
}

function Start-Site {
    Step '启动站点'

    if ((Invoke-Compose @('up', '-d', '--wait', 'app')) -ne 0) {
        Die '站点未能启动。'
    }
}

function Test-Runtime {
    Step '核对容器读得到配置'

    # 容器启动不等于配置读到了。应用读不到 .env 时吞下异常并返回空数组，照常启动、
    # 照常返回 200，只是取不到数据库连接串与主密钥 —— 而外部看一切都是好的。
    #
    # 判据是「容器用户读得到」，不是「宿主用户读得到」。以容器用户的身份再读一次。
    $output = & docker compose --project-directory $InstallDir -f (Join-Path $InstallDir $ComposeFile) `
        exec -T app sh -c 'test -r /app/.env && echo OK' 2>&1

    if ($LASTEXITCODE -ne 0 -or ($output -join '') -notmatch 'OK') {
        Warn '容器读不到 .env，站点会缺少数据库连接串与主密钥。'
        Die "请检查 $InstallDir\.env 的权限，确保容器用户可读。"
    }

    Say '容器读得到配置。'
}

function Wait-Http {
    param([int]$TimeoutSeconds = 180)

    Step '等待站点响应'

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $url = "http://127.0.0.1:$Port/"

    while ((Get-Date) -lt $deadline) {
        try {
            $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 5

            if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 400) {
                Say "站点已响应（HTTP $($response.StatusCode)）。"
                return
            }
        }
        catch {
            # 还没起来：继续等。
        }

        Start-Sleep -Seconds 3
    }

    $logHint = 'docker compose -f "' + (Join-Path $InstallDir $ComposeFile) + '" logs app'
    Die "站点在 $TimeoutSeconds 秒内没有响应。运行下面的命令看容器日志：`n  $logHint"
}

# ── 收尾 ────────────────────────────────────────────────────────────────────

function Write-State {
    param([hashtable]$Manifest)

    $state = [ordered]@{
        schema        = 1
        product       = 'icerya-space'
        installedAt   = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
        installDir    = $InstallDir
        platform      = 'windows/x86-64'
        projectName   = 'icerya-space-install'
        version       = $Manifest['VERSION']
        build         = $Manifest['BUILD']
        appImage      = $Manifest['APP_IMAGE']
        dbImage       = $Manifest['DB_IMAGE']
        volumes       = @(
            'icerya-space-install-db-data'
            'icerya-space-install-uploads'
            'icerya-space-install-releases'
        )
        network       = 'icerya-space-install-net'
        ports         = @($Port)
    }

    $path = Join-Path $InstallDir $StateFile

    # 同样不写 BOM。这一份是 JSON，带 BOM 时严格些的解析器会直接报错。
    $json = $state | ConvertTo-Json -Depth 5
    [System.IO.File]::WriteAllText(
        $path,
        $json,
        (New-Object System.Text.UTF8Encoding($false))
    )

    # 卸载脚本按这份记录判断「哪些是我们装的」—— 它是归属的唯一依据。
    & icacls $path /inheritance:r /grant:r "$($env:USERNAME):(R,W)" 'Administrators:(F)' *> $null
}

function Show-Report {
    param([hashtable]$Manifest)

    Say ''
    Say ('=' * 72)
    Say '  装好啦'
    Say ('=' * 72)
    Say ''
    Say "  站点地址   http://127.0.0.1:$Port"
    Say "  安装目录   $InstallDir"
    Say "  版本       $($Manifest['VERSION'])（构建号 $($Manifest['BUILD'])）"
    Say ''
    Say '  第一次打开会进入初始化向导，按提示走完即可。'
    Say '  数据库口令与主密钥在安装目录的 .env 里，换机器时要连同数据卷一起带走。'
    Say ''
}

# ── 主流程 ──────────────────────────────────────────────────────────────────

function Main {
    Say ''
    Say 'Omini Space 安装程序'
    Say ''

    # 先把环境摆出来再动手：出错时这几行能省掉「你那边到底是什么样子」的来回。
    # 路径一律用 -LiteralPath，它不会被当成通配符 —— 安装目录里出现 [ ] 时，
    # 用 Test-Path 会静默判成「不存在」，而 -LiteralPath 照实认。
    Say "PowerShell $($PSVersionTable.PSVersion)"
    Say "安装包目录 $BundleDir"
    Say "安装目录   $InstallDir"
    Say "端口       $Port"
    Say ''

    if (-not (Test-Path -LiteralPath $InstallDir)) {
        New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
    }

    $manifest = Read-Manifest

    Step '检查环境'

    if (-not (Find-Docker)) {
        Install-Docker
    }

    Say '找到 Docker。'
    Test-Disk
    Test-Port -Number $Port
    Test-KeptDatabase

    Install-Images -Manifest $manifest
    New-EnvFile -Manifest $manifest

    # 安装目录里放一份 compose，之后重启、升级都从这里走。
    Copy-Item -Path (Join-Path $BundleDir $ComposeFile) -Destination (Join-Path $InstallDir $ComposeFile) -Force

    Start-Database
    Invoke-Migrate
    Invoke-Seed
    Start-Site
    Test-Runtime
    Wait-Http

    Write-State -Manifest $manifest
    Show-Report -Manifest $manifest
}

Main
