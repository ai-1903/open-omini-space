#!/bin/sh
#
# icerya-space 安装程序。
#
#   ./install.sh
#
# 目标机器上没有 Node、没有 pnpm、没有源码。本脚本只依赖 shell 与 Docker，把应用
# 镜像与数据库镜像装载进去，跑一次迁移，然后启动站点并在 5500 端口服务。
#
# ── 写在前面：本脚本刻意不做的事 ────────────────────────────────────────────
#
# 写入只做两件：数据库迁移，以及写入初始数据（站点设置、内置媒体分类、系统分类、
# 示例文章与示例相册）。两件都是幂等的一次性动作。此外不删任何卷、不删任何镜像、
# 不碰用户已有的 Docker 配置。卸载由同目录的 uninstall.sh 负责，那份脚本会读取本
# 脚本写下的安装记录来决定删除范围。
#
# ── 为什么用 POSIX sh 而不是 bash ───────────────────────────────────────────
#
# 目标平台里 /bin/sh 可能是 dash、ash 或 bash 的 POSIX 模式，而 bash 本身不保证存在。
# 所以不用数组、不用 `[[`、不用 `local`、不用进程替换。自定位也不使用 readlink -f，
# 因为 macOS 上没有它。
#
# ── 关于 $DOCKER ────────────────────────────────────────────────────────────
#
# 本脚本全程用 $DOCKER 变量执行 docker 命令，取值可能是 `sudo docker` 两个词。因此
# 使用处一律不加引号（`$DOCKER ps` 而不是 `"$DOCKER" ps`），让 shell 做词分割。
# 看起来像漏了引号，是刻意的。

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

BUNDLE_DIR="$SCRIPT_DIR"
MANIFEST="$BUNDLE_DIR/manifest.env"

#
# 装到哪里。三个来路，优先级从高到低：
#
#   第一个参数      iCerya Center 走该条路径。目录由用户在「设置 · 软件安装位置」里定，
#                   而该值只有 App 知道 —— 不依赖环境变量传得进来。
#   ICERYA_HOME     手工调用时的一次性覆盖。
#   默认值          $HOME/icerya-space。
#
# 用 `${1:-}` 而不是 `$1`：`set -u` 下引用一个未传的位置参数会直接退出。
if [ -n "${1:-}" ]; then
  INSTALL_DIR="$1"
else
  INSTALL_DIR="${ICERYA_HOME:-$HOME/icerya-space}"
fi

#
# 静默模式。iCerya Center 在产品中心里驱动安装时设成 1。
#
# 只改两件事，不关闭任何输出：
#
#   1. 提问一律按「是」走（见 ask）。到该步无人能回答问题 ——
#      该问的 App 已经在自身一侧问过了（缺依赖弹窗）。
#   2. 进度改打 `icerya-progress <0-100>` 一类机器可读的行（见 progress_next）。
#
# 刻意不把其余输出吞掉。其余行是排查现场：App 把整段输出收进安装日志，
# 出错时打包给用户看。吞掉的话，用户拿来求助的日志里就只剩进度数字了。
QUIET="${ICERYA_QUIET:-0}"

#
# 覆盖安装。更新时由 iCerya Center 置 1。
#
# 放行两处平时必须拦住的检查，而两者都只在「重装同一套东西」时才成立：
#
#   一、已有一份安装记录     平时含义是「本机已经装过了」，该停下来问清楚；
#                            更新时恰恰是要更新的版本。
#   二、站点端口已被占用     平时是冲突；更新时占着端口的是要替换掉的容器，
#                            而 compose 会停掉旧容器再起新的。
#
# 不要当作「跳过检查」的通用开关。只回答一个问题：「我要覆盖的是
# 属于本人的一套」。任何别的用途下，两条检查都必须照常拦住。
REINSTALL="${ICERYA_REINSTALL:-0}"

COMPOSE_FILE="docker-compose.install.yml"
STATE_FILE=".icerya-install.json"

DOCKER="docker"

# 由 manifest.env 填入。
VERSION=""
BUILD=""
PLATFORM=""
BUILD_CHANNEL=""
APP_IMAGE=""
DB_IMAGE=""
APP_TAR=""
DB_TAR=""
APP_TAR_SHA256=""
DB_TAR_SHA256=""

# ---------------------------------------------------------------------------
# 输出
# ---------------------------------------------------------------------------
#
# 有终端时才上色。管道或重定向到文件时保持纯文本，否则日志里全是转义序列。

if [ -t 1 ]; then
  C_RESET=$(printf '\033[0m')
  C_DIM=$(printf '\033[2m')
  C_BOLD=$(printf '\033[1m')
  C_RED=$(printf '\033[31m')
  C_CLEAR=$(printf '\r\033[K')
else
  C_RESET=""
  C_DIM=""
  C_BOLD=""
  C_RED=""
  C_CLEAR=""
fi

# 进度行是一条还没收尾的长行。任何消息要先把那一行断掉，否则文字会接在
# 「... 40%」后面。正常安装时没有消息，所以那一行从头到尾不被打断。
say() {
  break_progress
  printf '%s\n' "$*"
}
note() {
  break_progress
  printf '%s%s%s\n' "$C_DIM" "$*" "$C_RESET"
}
warn() {
  break_progress
  printf '%s%s%s\n' "$C_RED" "$*" "$C_RESET" >&2
}
die() {
  break_progress
  printf '\n%s%s%s\n' "$C_RED" "$*" "$C_RESET" >&2
  exit 1
}

# ---------------------------------------------------------------------------
# 进度
# ---------------------------------------------------------------------------
#
# 十一个步骤，按顺序铺满 0 到 100，每处十。条件性的那一处不计入，免得占掉一个
# 百分点、把十的网格打乱。
# 百分比由步数算出来，不写死 —— 以后增删步骤只要改 PROGRESS_TOTAL。
#
# 进度是累加的一条长行，已经打出去的百分比留在那里不动：
#
#   Copying and installing: 0%... 10%... 20%... 30%... ... 100%
#
# 这一行本身就是走到哪里的记录，所以不删改前面任何一段。终端与重定向到文件两种
# 情形打出来的内容完全一样，日志里能原样读到。
PROGRESS_STEP=0
PROGRESS_TOTAL=11
PROGRESS_OPEN=0

progress_next() {
  pct=$(( PROGRESS_STEP * 100 / (PROGRESS_TOTAL - 1) ))

  if [ "$QUIET" = "1" ]; then
    #
    # 给 iCerya Center 读的行。
    #
    # 与产品中心之间的约定，改动要两边一起改：App 认 `icerya-progress`
    # 该前缀加一个 0 到 100 的数，映射到安装进度环的最后四分之一。
    # 不认的行一律忽略，所以别的输出照打不影响。
    printf '%s %s\n' 'icerya-progress' "$pct"
  else
    if [ "$PROGRESS_STEP" -eq 0 ]; then
      printf 'Copying and installing: %s%%' "$pct"
    else
      printf '... %s%%' "$pct"
    fi

    # 只有「尚未收尾的长行」才需要 break_progress 去断。
    # 静默模式每一行都自带换行，置上只会让下一条消息前多出一个空行。
    PROGRESS_OPEN=1
  fi

  PROGRESS_STEP=$(( PROGRESS_STEP + 1 ))
}

# 给进度行补上结尾换行符。已经收尾过就什么都不做。
break_progress() {
  if [ "$PROGRESS_OPEN" = "1" ]; then
    printf '\n'
    PROGRESS_OPEN=0
  fi
}

# 正常安装只留进度与收尾那一行。下面这些中间状态属于排查信息：顺利时打出来是噪音，
# 出错时由 die 连同现场一起带出来。需要看全过程时设 ICERYA_VERBOSE=1。
VERBOSE="${ICERYA_VERBOSE:-0}"

info() {
  [ "$VERBOSE" = "1" ] || return 0

  printf '%s' "$C_CLEAR"
  printf '%s\n' "$*"
}

# 读一行用户输入。优先从 /dev/tty 读而不是 stdin：stdin 可能被重定向（例如以
# `sh install.sh < /dev/null` 运行），而提示要能被看见、被回答。
#
# ⚠️ **判据是「能不能真的打开」，不是 `[ -r ]`。** 实测踩过：`[ -r /dev/tty ]` 只看
# 权限位，在没有控制终端的场合（ssh 里跑、容器里跑、multipass exec）照样返回真，
# 而 `read < /dev/tty` 会以 No such device or address 失败。原先写成 `[ -r ]` 时，
# 那条分支返回空串，于是每一次确认都变成「否」—— 安装会静默中止在第一处提问。
#
# 直接试着读：重定向失败则该命令失败，此时再退回 stdin。两个方向都对。
# ⚠️ 提示语必须走 **stderr**。调用处写的是 `answer=$(ask "...")`，而命令替换捕获的是
# stdout —— 提示语打进 stdout 时，它会连同答案一起被装进变量，于是 `answer` 变成
# 「提示语 + yes」而不是 `yes`。实测踩过：提示语一个字都没显示出来，而每一处确认都
# 判成「否」。
ask() {
  #
  # 静默模式下不问，一律按「是」走。
  #
  # 并非「图省事」，是因为无人能回答：App 是从自身进程里起的该脚本，
  # 该侧无终端，也来不及把问题呈现给用户。真要问，该问的在 App 一侧已经问过了
  # （缺依赖弹窗即是）。
  #
  # 于是静默模式不能用在「答错代价很大」的地方。平台对不上就不走此处，
  # 由 preflight 自行判了一次 —— 该情形下继续装要付模拟运行的代价，
  # 不能替用户点头。
  if [ "$QUIET" = "1" ]; then
    printf '%s' 'yes'
    return 0
  fi

  printf '%s' "$1" >&2
  REPLY=""

  # ⚠️ `2>/dev/null` 必须写在 `< /dev/tty` **前面**。重定向从左到右生效，反过来的
  # 话打开失败时错误还没有被重定向，那句 Device not configured 会直接打到屏幕上。
  if ! read -r REPLY 2>/dev/null < /dev/tty; then
    read -r REPLY || REPLY=""
  fi

  printf '%s' "$REPLY"
}

# ---------------------------------------------------------------------------
# 一、预检
# ---------------------------------------------------------------------------

read_manifest() {
  [ -f "$MANIFEST" ] || die "Incomplete package: manifest.env is missing ($MANIFEST)."

  while IFS= read -r line; do
    case "$line" in
      '' | '#'*) continue ;;
    esac

    key=${line%%=*}
    value=${line#*=}

    case "$key" in
      VERSION) VERSION="$value" ;;
      BUILD) BUILD="$value" ;;
      PLATFORM) PLATFORM="$value" ;;
      BUILD_CHANNEL) BUILD_CHANNEL="$value" ;;
      APP_IMAGE) APP_IMAGE="$value" ;;
      DB_IMAGE) DB_IMAGE="$value" ;;
      APP_TAR) APP_TAR="$value" ;;
      DB_TAR) DB_TAR="$value" ;;
      APP_TAR_SHA256) APP_TAR_SHA256="$value" ;;
      DB_TAR_SHA256) DB_TAR_SHA256="$value" ;;
    esac
  done < "$MANIFEST"

  [ -n "$APP_IMAGE" ] || die "manifest.env has no APP_IMAGE. The package is broken."
  [ -n "$DB_IMAGE" ] || die "manifest.env has no DB_IMAGE. The package is broken."
}

pick_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    SHA256_CMD="sha256sum"
  elif command -v shasum >/dev/null 2>&1; then
    SHA256_CMD="shasum -a 256"
  else
    die "Neither sha256sum nor shasum was found, so the package cannot be verified."
  fi
}

# 宿主架构，取值形如 linux/amd64。
host_platform() {
  os=$(uname -s)
  machine=$(uname -m)

  case "$os" in
    Linux) os_part="linux" ;;
    Darwin) os_part="darwin" ;;
    *) die "Unsupported operating system: $os. This installer runs on Linux and macOS." ;;
  esac

  case "$machine" in
    x86_64 | amd64) arch_part="amd64" ;;
    aarch64 | arm64) arch_part="arm64" ;;
    *) die "Unsupported processor architecture: $machine." ;;
  esac

  printf '%s/%s' "$os_part" "$arch_part"
}

# 宿主对外的 IP。站点的端口绑在 0.0.0.0，所以局域网里用这个地址就能访问 ——
# 而 127.0.0.1 只有装站点的那台机器自己打得开。
#
# 先问路由：向一个公网地址查路由，取内核选中的源地址。多网卡时这个答案比
# hostname -I 更贴切，后者只取第一个地址，可能是张不用的网卡。
#
# ⚠️ 探不到就退回 127.0.0.1，绝不打印空值 —— 空地址拼出来的 URL 点不开，
# 而用户会以为是站点没装好。ip 与 hostname 都只是可选工具，脚本只保证有 tar 与 uname。
host_ip() {
  ip_addr=""

  if command -v ip >/dev/null 2>&1; then
    ip_addr=$(ip route get 1.1.1.1 2>/dev/null |
      awk '{ for (i = 1; i <= NF; i++) if ($i == "src") { print $(i + 1); exit } }')
  fi

  if [ -z "$ip_addr" ] && command -v hostname >/dev/null 2>&1; then
    ip_addr=$(hostname -I 2>/dev/null | awk '{ print $1 }')
  fi

  printf '%s' "${ip_addr:-127.0.0.1}"
}

check_tools() {
  for tool in tar uname; do
    command -v "$tool" >/dev/null 2>&1 || die "Required tool is missing: $tool."
  done
}

# 镜像解压后约为压缩包的两倍，另加数据库与上传目录的余量。
check_disk() {
  avail_kb=$(df -Pk "$HOME" 2>/dev/null | awk 'NR==2 { print $4 }')
  [ -n "$avail_kb" ] || return 0

  need_kb=2097152

  if [ "$avail_kb" -lt "$need_kb" ]; then
    die "Not enough disk space. About 2 GB is required, but $((avail_kb / 1024)) MB is available."
  fi
}

check_port() {
  port="$1"

  busy=""

  if command -v ss >/dev/null 2>&1; then
    ss -ltn 2>/dev/null | awk '{ print $4 }' | grep -qE "[:.]${port}\$" && busy=1
  elif command -v lsof >/dev/null 2>&1; then
    #
    # macOS 上无 ss，而其 netstat 与 Linux 版本不是一套东西：
    # `-l` 不过滤监听、`-t` 认不得，输出里连正在连出去的连接都在。
    # 按 Linux 的写法去解析，会把一条连往某个 5500 端口的出站连接读成
    # 「本机 5500 被占用」—— 会得出「什么都没装却报端口冲突」。
    #
    # lsof 两边都有，`-sTCP:LISTEN` 的语义也明确。比 ss 慢一些，所以排在后面。
    lsof -nP -iTCP:"${port}" -sTCP:LISTEN >/dev/null 2>&1 && busy=1
  elif command -v netstat >/dev/null 2>&1; then
    netstat -ltn 2>/dev/null | awk '{ print $4 }' | grep -qE "[:.]${port}\$" && busy=1
  fi

  if [ -n "$busy" ]; then
    die "Port $port is already in use. Free it, or set ICERYA_PORT to another one."
  fi
}

check_existing() {
  if [ "$REINSTALL" = "1" ]; then
    say "An existing installation was found at $INSTALL_DIR"
    note "Reinstalling over it. The database and uploads are kept."
    return 0
  fi

  if [ -f "$INSTALL_DIR/$STATE_FILE" ]; then
    say "An existing installation was found at $INSTALL_DIR"
    note "This version installs a new site only. Upgrading in place is not supported."
    note "To reinstall, run $INSTALL_DIR/uninstall.sh first."
    exit 1
  fi
}

preflight() {
  progress_next

  read_manifest
  pick_sha256

  host=$(host_platform)

  # 平台对不上就不再往下走。
  if [ "$host" != "$PLATFORM" ]; then
    warn "This package targets $PLATFORM, but this machine is $host."

    #
    # 静默模式下此处是致命的，不是「问一句然后继续」。
    #
    # 平台对不上意味着全套东西要运行在模拟之下，而该情况在 App 一侧应当被明确
    # 告知并同意 —— 一个静默的安装过程不能替用户做该决定。何况此处也无人可问。
    #
    # 该条同时取代了此前的「本安装程序只在 Linux 上运行，macOS 请用 macOS 包」：
    # 现在 macOS 包存在了，判据从「系统是不是 Linux」变成了「该包是不是给本台
    # 机器的」，而后者本来就是真正要问的问题。
    if [ "$QUIET" = "1" ]; then
      die "Package $VERSION targets $PLATFORM, but this machine is $host. Install the matching package."
    fi

    answer=$(ask "继续需要模拟运行，性能会明显下降。输入 yes 继续：")
    [ "$answer" = "yes" ] || die "Cancelled."
  fi

  check_tools
  check_disk

  # 覆盖安装时不查端口 —— 占着端口的是要被替换掉的容器。
  [ "$REINSTALL" = "1" ] || check_port "${ICERYA_PORT:-5500}"

  check_existing

  info "Environment check passed. Package $VERSION, build $BUILD."
}

# ---------------------------------------------------------------------------
# 二、Docker
# ---------------------------------------------------------------------------
#
# 检测返回三种结果，而不是一个布尔值。区别在于「装了但当前 shell 没有组权限」这一
# 种：此时 docker 可用，只是要 sudo。把三种分开，才能在不为用户擅改系统组的前提下
# 走完全程。

DOCKER_STATE=""

detect_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    DOCKER_STATE="missing"
    return
  fi

  if docker info >/dev/null 2>&1; then
    DOCKER_STATE="ready"
    return
  fi

  if sudo -n docker info >/dev/null 2>&1; then
    DOCKER_STATE="needs-sudo"
    return
  fi

  # sudo 需要密码。先前台问一次，之后再走非交互路径。
  if command -v sudo >/dev/null 2>&1 && sudo docker info >/dev/null 2>&1; then
    DOCKER_STATE="needs-sudo"
    return
  fi

  DOCKER_STATE="broken"
}

install_docker() {
  #
  # macOS 上不装 Docker，直接把话说清楚。
  #
  # 下方的官方脚本是给 Linux 的：装 dockerd、配 systemd、把用户加进 docker 组 ——
  # 在 macOS 上执行只会失败。macOS 上的容器引擎是一个应用（Docker Desktop、OrbStack
  # 之类），安装要下几百 MB 的包、要用户点几下授权，还可能要求重启。
  # 并非安装脚本该替人做的事，更不该瞒着人做。
  #
  # iCerya Center 在自身一侧已经探过、也装过（`EnvironmentProbe` 走 Homebrew cask）。
  # 到该步还缺，说明该侧未走通 —— 如实报出去，比在此处再试一次有用。
  if [ "$(uname -s)" = "Darwin" ]; then
    die "Docker is not available. Install and start Docker Desktop (or another container runtime) first."
  fi

  say "Docker was not found."
  answer=$(ask "使用官方脚本安装 Docker？需要管理员权限。输入 yes 继续：")
  [ "$answer" = "yes" ] || die "Cancelled. Run this script again once Docker is installed."

  [ "$(id -u)" -eq 0 ] || command -v sudo >/dev/null 2>&1 ||
    die "Installing Docker needs root privileges or sudo."

  say "Downloading and running the official Docker installation script."

  if command -v curl >/dev/null 2>&1; then
    curl -fsSL https://get.docker.com | ${SUDO:-} sh
  elif command -v wget >/dev/null 2>&1; then
    wget -qO- https://get.docker.com | ${SUDO:-} sh
  else
    die "Neither curl nor wget was found, so the Docker installation script cannot be downloaded."
  fi

  if command -v systemctl >/dev/null 2>&1; then
    ${SUDO:-} systemctl enable --now docker >/dev/null 2>&1 || true
  elif command -v service >/dev/null 2>&1; then
    ${SUDO:-} service docker start >/dev/null 2>&1 || true
  fi

  DOCKER_INSTALLED_BY_US="true"

  if id -nG 2>/dev/null | grep -qw docker; then
    DOCKER_USER_ADDED="false"
  else
    ${SUDO:-} usermod -aG docker "$(id -un)" >/dev/null 2>&1 || true
    DOCKER_USER_ADDED="true"
  fi
}

bootstrap_docker() {
  progress_next

  DOCKER_INSTALLED_BY_US="false"
  DOCKER_USER_ADDED="false"

  detect_docker

  case "$DOCKER_STATE" in
    ready)
      info "Docker is ready."
      ;;
    needs-sudo)
      DOCKER="sudo docker"
      say "Docker is installed, but the current user is not in the docker group."
      note "The remaining commands run with sudo. Log out and back in afterwards to drop it."
      ;;
    missing)
      SUDO=""
      [ "$(id -u)" -eq 0 ] || SUDO="sudo"
      install_docker
      detect_docker
      case "$DOCKER_STATE" in
        ready) ;;
        *) DOCKER="sudo docker" ;;
      esac
      ;;
    broken)
      die "Docker is present, but the daemon cannot be reached. Make sure the Docker service is running."
      ;;
  esac

  # compose v2 的两项语法在本项目的 compose 文件里用到了：变量必填的 ${VAR:?} 与
  # up 的 --wait。v1 的 docker-compose 二进制不支持。
  if ! $DOCKER compose version >/dev/null 2>&1; then
    die "docker compose is unavailable. Docker Compose v2 is required."
  fi

  DOCKER_SERVER_VERSION=$($DOCKER info --format '{{.ServerVersion}}' 2>/dev/null || echo "unknown")
  info "Docker $DOCKER_SERVER_VERSION, compose $($DOCKER compose version --short 2>/dev/null || echo unknown)."
}

# ---------------------------------------------------------------------------
# 三、装载镜像
# ---------------------------------------------------------------------------

verify_and_load() {
  archive="$1"
  expected="$2"
  label="$3"

  [ -f "$BUNDLE_DIR/$archive" ] || die "Incomplete package: $archive is missing."

  info "Verifying the $label"
  actual=$(cd "$BUNDLE_DIR" && $SHA256_CMD "$archive" | awk '{ print $1 }')

  [ "$actual" = "$expected" ] ||
    die "The $label failed verification. The file was damaged in transit. Download the package again."

  info "Loading the $label"
  $DOCKER load -i "$BUNDLE_DIR/$archive" >/dev/null || die "The $label failed to load."
}

# 数据库卷存在、而安装记录不存在，说明上一次卸载保留了数据卷。
#
# ⚠️ 这一条是实测撞出来的，必须在**生成新口令之前**拦住。
#
# Postgres 的 POSTGRES_PASSWORD **只在数据目录为空时生效**。卷里已经有一份初始化过的
# 数据时，compose 传进去的新口令被忽略，库仍然认旧口令。而症状出现在「执行数据库
# 迁移」那一步，报 password authentication failed —— 离真正的原因隔了整整三步，
# 看着像口令写错了或者网络问题。
#
# 所以这里不猜、也不擅自删卷：删卷会带走站点的全部内容。两条路都写出来交给用户选。
check_kept_database() {
  #
  # 先确认有无安装记录 —— 注释里说了，却一直没执行。
  #
  # 只在「卷还在、而此处无安装记录」时才成立：属于上一次卸载留下的数据库，
  # 而该口令是创建时定下的，与本次新生成的 .env 对不上。
  #
  # 漏了前面一句的后果是覆盖安装必然误报：更新一趟里卷当然在、
  # 记录当然也在，而该套自身的卷正是如此。用户会看到一段讲「上次卸载留下的口令」
  # 的话，然后安装停下 —— 而他明明只是想更新。
  [ -f "$INSTALL_DIR/$STATE_FILE" ] && return 0

  volume="icerya-space-install-db-data"

  $DOCKER volume inspect "$volume" >/dev/null 2>&1 || return 0

  say "Volume $volume already exists, but there is no installation record here."
  say "It was kept when the site was uninstalled, and its database still uses the"
  say "password from when it was created."
  say "That password takes effect only the first time the volume is initialized."
  say "Editing .env afterwards does not change it."
  say ""
  say "To reuse its data, restore the previous configuration first, then run this"
  say "script again:"
  say "  mv $INSTALL_DIR/env.backup $INSTALL_DIR/.env"
  say ""
  say "To start over, deleting all site content and uploaded files:"
  say "  $DOCKER volume rm $volume icerya-space-install-uploads icerya-space-install-releases"

  die "Stopped. Nothing was changed."
}

load_images() {
  progress_next
  verify_and_load "$APP_TAR" "$APP_TAR_SHA256" "application image"
  verify_and_load "$DB_TAR" "$DB_TAR_SHA256" "database image"

  $DOCKER image inspect "$APP_IMAGE" >/dev/null 2>&1 ||
    die "Image $APP_IMAGE is missing after loading."
  $DOCKER image inspect "$DB_IMAGE" >/dev/null 2>&1 ||
    die "Image $DB_IMAGE is missing after loading."

  info "Images are ready."
}

# ---------------------------------------------------------------------------
# 四、写安装目录与配置
# ---------------------------------------------------------------------------

random_password() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  else
    LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom 2>/dev/null | head -c 32 || true
  fi
}

detect_timezone() {
  if command -v timedatectl >/dev/null 2>&1; then
    zone=$(timedatectl show -p Timezone --value 2>/dev/null || true)
    case "$zone" in
      */*) printf '%s' "$zone"; return ;;
    esac
  fi

  if [ -L /etc/localtime ]; then
    zone=$(readlink /etc/localtime 2>/dev/null || true)
    zone=${zone#*/zoneinfo/}
    case "$zone" in
      */*) printf '%s' "$zone"; return ;;
    esac
  fi

  printf '%s' "Asia/Shanghai"
}

write_install_dir() {
  progress_next

  mkdir -p "$INSTALL_DIR"

  # compose 文件与卸载脚本是功能性的，缺了就装不起来也卸不干净。README 与 .env
  # 样例只是文档，缺了不该拦住安装。
  for name in "$COMPOSE_FILE" uninstall.sh; do
    [ -f "$BUNDLE_DIR/$name" ] || die "安装包不完整：找不到 $name。"
    cp "$BUNDLE_DIR/$name" "$INSTALL_DIR/$name"
  done

  # ⚠️ 用 if 而不是 `[ -f ] && cp`。后者在文件不存在时让所在函数以非零返回，而
  # set -e 对函数最后一句按返回值处理 —— 实测会让脚本在安装目录刚建好时直接退出，
  # 且什么都不打印。if 的假分支返回 0。
  for name in README.txt .env.example; do
    if [ -f "$BUNDLE_DIR/$name" ]; then
      cp "$BUNDLE_DIR/$name" "$INSTALL_DIR/$name"
    fi
  done

  info "Install directory $INSTALL_DIR"
}

# 配置文件的权限改成「宿主用户可读写、容器用户可读」。
#
# 有两个读者，需求并不相同：
#
#   宿主用户   docker compose 要读它做变量替换（APP_IMAGE_REF、POSTGRES_PASSWORD）
#   容器 1001  应用要读它取数据库连接串与主密钥；容器侧以只读方式接入，故不必可写
#
# 所以保留属主、把组改成 1001、权限设为 640。两侧都读得到，且不必让全世界读到。
#
# 实测踩过：改成 1001:1001 加 600 是错的 —— 容器读得到，而宿主用户读不到，
# compose 在做变量替换时就失败，症状停在「启动数据库」那一步，离真正的原因隔了一层。
#
# 直接改不动时借 docker 守护进程的 root 身份。普通用户下 chgrp 会失败，而普通用户
# 正是最常见的安装姿势。
fix_env_perms() {
  chmod 640 "$INSTALL_DIR/.env" 2>/dev/null &&
    chgrp 1001 "$INSTALL_DIR/.env" 2>/dev/null && return 0

  $DOCKER run --rm --user root --entrypoint sh \
    -v "$INSTALL_DIR:/icerya-env-fix" "$APP_IMAGE" \
    -c 'chown :1001 /icerya-env-fix/.env && chmod 640 /icerya-env-fix/.env' \
    >/dev/null 2>&1 && return 0

  return 1
}

write_env() {
  progress_next

  # keygen 不经过 compose：它不需要数据库，也不该因为 compose 要解析整个文件而
  # 多一个失败面。
  master_key=$($DOCKER run --rm "$APP_IMAGE" keygen 2>/dev/null | sed -n 's/^SYSTEM_KEY=//p')

  case "$master_key" in
    v1:*) ;;
    *) die "Failed to generate the master key." ;;
  esac

  # v1: 之后是 96 字节的 base64url，恰好 128 个字符，合计 131。
  if [ "${#master_key}" -ne 131 ]; then
    die "The master key has an unexpected length."
  fi

  password=$(random_password)
  [ -n "$password" ] || die "Failed to generate the database password."

  timezone=$(detect_timezone)

  # umask 让文件在写入过程中就不会被其他用户读到。
  old_umask=$(umask)
  umask 077

  cat > "$INSTALL_DIR/.env" <<ENVEOF
# icerya-space 站点配置。由 install.sh 生成。
#
# 数据库口令与主密钥都在这里。换机器时请连同数据卷一起带走：覆盖主密钥会让已经
# 加密的值永久解不开，且不会有任何报错。
POSTGRES_USER=icerya
POSTGRES_PASSWORD=$password
POSTGRES_DB=icerya_space
APP_IMAGE_REF=$APP_IMAGE
APP_PORT=${ICERYA_PORT:-5500}
TZ=$timezone
SYSTEM_KEY=$master_key
ENVEOF

  umask "$old_umask"
  chmod 600 "$INSTALL_DIR/.env"

  if ! fix_env_perms; then
    chmod 644 "$INSTALL_DIR/.env" 2>/dev/null || true
    warn "Could not set the group of $INSTALL_DIR/.env to the container user (gid 1001)."
    warn "Read access was granted instead."
    say "That file holds the database password and the master key, and other local"
    say "users can now read it. Run this as root to tighten it:"
    say "  chgrp 1001 $INSTALL_DIR/.env && chmod 640 $INSTALL_DIR/.env"
  fi

  info "Configuration written to $INSTALL_DIR/.env"
}

compose() {
  $DOCKER compose --project-directory "$INSTALL_DIR" -f "$INSTALL_DIR/$COMPOSE_FILE" "$@"
}

# ---------------------------------------------------------------------------
# 五、起库、迁移、起站点
# ---------------------------------------------------------------------------

start_db() {
  progress_next
  compose up -d --wait db || die "The database failed to start."
  info "Database is ready."
}

run_migrate() {
  progress_next

  # 顺序是有意的：迁移必须夹在库起来之后、应用起来之前。应用启动时会断言库的结构
  # 与代码一致，落后即以退出码 1 结束，容器随后无限重启。
  compose run --rm --no-deps app migrate || die "The database migration failed. The site was not started."
}

# 站点设置、内置媒体分类、系统分类、示例文章与示例相册。
#
# 缺了这一步的后果不是「界面难看」，而是功能不可用：媒体分类那六行没了，每次上传
# 都报「媒体分类「…」不存在。」，文件页与照片页直接 404。实测踩过（见 co-work.md）。
#
# 与迁移同为一次性动作，同样夹在库起来之后、应用起来之前。种子是幂等的：重复执行
# 只补齐缺失的行，不覆盖已有内容。
run_seed() {
  progress_next
  compose run --rm --no-deps app seed || die "Seeding the initial data failed. The site was not started."
}

start_app() {
  progress_next
  compose up -d --wait app || die "The site failed to start."
}

# 容器启动不等于配置读到了。
#
# src/lib/env-file.ts 读不到 .env 时吞下异常并返回空数组，应用照常启动、照常返回
# 200，只是取不到数据库连接串与主密钥 —— wait_http 会判成功，而站点是残的。
#
# 实测踩过：镜像里 adduser 少了 --ingroup，容器 gid 成了 65533，而安装器给 .env 设的
# 权限是「组 1001 可读」，启动输出 Failed to load env from .env  EACCES。
#
# 判据是「容器用户读得到」，不是「宿主用户读得到」。以容器用户的身份再读一次。
verify_runtime() {
  progress_next

  gid=$(compose exec -T app id -g 2>/dev/null | tr -d '\r\n' || echo "")

  if [ "$gid" != "1001" ]; then
    die "The container user belongs to group ${gid:-unknown}, but the installer set .env to be readable by group 1001. The site starts but cannot read the database URL or the master key. This is a defect in the image; please report it together with the output of: $DOCKER run --rm --entrypoint id $APP_IMAGE -g"
  fi

  if ! compose exec -T app cat /app/.env >/dev/null 2>&1; then
    die "The container user cannot read $INSTALL_DIR/.env. The site starts but cannot read the database URL or the master key. On the host, check: ls -l $INSTALL_DIR/.env ; $DOCKER compose -f $INSTALL_DIR/$COMPOSE_FILE exec -T app id -g. The expected state is group 1001, mode 640, and a container user in group 1001."
  fi

  info "The container user (gid 1001) can read .env."
}

wait_http() {
  progress_next

  port="${ICERYA_PORT:-5500}"
  url="http://127.0.0.1:$port/"

  i=0
  while [ "$i" -lt 60 ]; do
    if command -v curl >/dev/null 2>&1; then
      if curl -fsS -m 5 -o /dev/null "$url" 2>/dev/null; then
        info "The site is responding at $url."
        return 0
      fi
    else
      # 没有宿主工具时借容器里的 node 发一次请求。网络指向安装栈自己的网络。
      if $DOCKER run --rm --network icerya-space-install-net --entrypoint node \
        "$APP_IMAGE" -e "fetch('http://app:3000/').then(function(r){process.exit(r.status<500?0:1)}).catch(function(){process.exit(1)})" \
        >/dev/null 2>&1; then
        info "The site is responding inside the container."
        return 0
      fi
    fi

    i=$((i + 1))
    sleep 2
  done

  die "The site did not respond within 120 seconds. Check the logs with:
  $DOCKER compose -f $INSTALL_DIR/$COMPOSE_FILE logs app"
}

# HTTP 200 说明不了跑的是哪一版。跑起来的代码住在版本卷里，镜像里那份只是种子，
# 所以要看槽里的版本号。
report_version() {
  slot=$(compose exec -T app cat /app-releases/current 2>/dev/null | tr -d '\r\n' || echo "")

  case "$slot" in
    a | b)
      running=$(compose exec -T app node -p \
        "require('/app-releases/$slot/package.json').version" 2>/dev/null | tr -d '\r\n' || echo "unknown")
      info "Running slot $slot, site version $running."
      ;;
    *)
      info "Could not read the running slot number."
      ;;
  esac
}

# ---------------------------------------------------------------------------
# 六、安装记录
# ---------------------------------------------------------------------------

write_state() {
  port="${ICERYA_PORT:-5500}"
  now=$(date -u '+%Y-%m-%dT%H:%M:%SZ')

  cat > "$INSTALL_DIR/$STATE_FILE" <<STATEEOF
{
  "schema": 1,
  "product": "icerya-space",
  "installedAt": "$now",
  "installDir": "$INSTALL_DIR",
  "platform": "$PLATFORM",
  "projectName": "icerya-space-install",
  "version": "$VERSION",
  "build": "$BUILD",
  "buildChannel": "$BUILD_CHANNEL",
  "appImage": "$APP_IMAGE",
  "dbImage": "$DB_IMAGE",
  "volumes": [
    "icerya-space-install-db-data",
    "icerya-space-install-uploads",
    "icerya-space-install-releases"
  ],
  "network": "icerya-space-install-net",
  "ports": [$port],
  "docker": {
    "preexisting": $([ "$DOCKER_INSTALLED_BY_US" = "true" ] && echo false || echo true),
    "installedByUs": $DOCKER_INSTALLED_BY_US,
    "userAddedToGroup": $DOCKER_USER_ADDED,
    "serverVersion": "$DOCKER_SERVER_VERSION"
  }
}
STATEEOF

  chmod 600 "$INSTALL_DIR/$STATE_FILE"
}

report() {
  break_progress

  port="${ICERYA_PORT:-5500}"

  printf '%sOmini Space is now available at "http://%s:%s"%s\n\n' \
    "$C_BOLD" "$(host_ip)" "$port" "$C_RESET"

  if [ "$DOCKER_USER_ADDED" = "true" ]; then
    note "The current user was added to the docker group. Log out and back in for it to take effect; until then keep using sudo."
  fi
}

# ---------------------------------------------------------------------------

SUDO=""
preflight
bootstrap_docker
check_kept_database
load_images
write_install_dir
write_env
start_db
run_migrate
run_seed
start_app
verify_runtime
wait_http
report_version
write_state
report
