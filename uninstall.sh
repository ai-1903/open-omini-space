#!/bin/sh
#
# icerya-space 卸载程序。
#
#   ~/icerya-space/uninstall.sh
#
# ── 删除范围的判据 ──────────────────────────────────────────────────────────
#
# 一切以安装时写下的 .icerya-install.json 为准。三种情形：
#
#   记录在，且 Docker 是安装前就有的      容器、网络、两个镜像、安装目录；Docker 不动
#   记录在，且 Docker 由本程序安装        同上；Docker 另问一次，默认保留
#   记录不在                              只按精确 tag 删两个镜像；卷与 Docker 都不动
#
# ── 为什么记录丢了要往「少删」那一侧倒 ──────────────────────────────────────
#
# 记录是判断「哪些东西属于 icerya-space」的唯一依据。没有它，卷名仍能从 compose
# 文件推出来，但「这些卷确实属于本站」推不出来 —— 猜错的后果是删掉别人的数据。所以
# 那一行不猜：打印卷名与现成的删除命令，由人决定。
#
# 最坏的后果因此是「该删的没删」，而不是「删了不该删的」。Docker 永远不会在记录
# 缺失时被移除 —— 它是用户机器上的基础设施，不是本站的附属品。
#
# ── 同样不进这一步的 ────────────────────────────────────────────────────────
#
# 不执行 docker system prune、不执行 image prune、不按镜像名模糊删除。删除一律按
# 安装记录里的精确 tag 进行。

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
INSTALL_DIR="${ICERYA_HOME:-$SCRIPT_DIR}"
STATE_FILE="$INSTALL_DIR/.icerya-install.json"
COMPOSE_FILE="$INSTALL_DIR/docker-compose.install.yml"

DOCKER="docker"

if [ -t 1 ]; then
  C_RESET=$(printf '\033[0m')
  C_DIM=$(printf '\033[2m')
  C_BOLD=$(printf '\033[1m')
  C_RED=$(printf '\033[31m')
else
  C_RESET=""
  C_DIM=""
  C_BOLD=""
  C_RED=""
fi

# 进度行是一条还没收尾的长行。任何消息要先把那一行断掉，否则文字会接在
# 「... 40%」后面。正常卸载时没有消息，所以那一行从头到尾不被打断。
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
# 六个步骤，按顺序铺满 0 到 100，每处二十。条件性的那一处（Docker）不计入，
# 免得占掉一格、把二十的网格打乱。理由与 install.sh 那一份相同。
#
# 进度是累加的一条长行，已经打出去的百分比留在那里不动：
#
#   Uninstalling iCerya Space: 0%... 20%... 40%... 60%... 80%... 100%
PROGRESS_STEP=0
PROGRESS_TOTAL=6
PROGRESS_OPEN=0

progress_next() {
  pct=$(( PROGRESS_STEP * 100 / (PROGRESS_TOTAL - 1) ))

  if [ "$PROGRESS_STEP" -eq 0 ]; then
    printf 'Uninstalling iCerya Space: %s%%' "$pct"
  else
    printf '... %s%%' "$pct"
  fi

  PROGRESS_STEP=$(( PROGRESS_STEP + 1 ))
  PROGRESS_OPEN=1
}

# 给进度行补上结尾换行符。已经收尾过就什么都不做。
break_progress() {
  if [ "$PROGRESS_OPEN" = "1" ]; then
    printf '\n'
    PROGRESS_OPEN=0
  fi
}

# 正常卸载只留进度与最后那一行。下面这些中间状态属于排查信息：顺利时打出来是噪音，
# 出错时由 die 连同现场一起带出来。需要看全过程时设 ICERYA_VERBOSE=1。
VERBOSE="${ICERYA_VERBOSE:-0}"

info() {
  [ "$VERBOSE" = "1" ] || return 0

  break_progress
  printf '%s\n' "$*"
}

# 判据是「能不能真的打开」，不是 `[ -r ]`。理由与 install.sh 那一份逐字相同：
# `[ -r /dev/tty ]` 在没有控制终端的场合照样为真，而打开会失败，于是每一次确认都
# 变成「否」—— 卸载会静默中止在第一处提问。
# 提示语走 stderr：调用处是 `answer=$(ask "...")`，而命令替换捕获 stdout，打进
# stdout 的提示语会连同答案一起被装进变量。理由与 install.sh 那一份相同。
ask() {
  printf '%s' "$1" >&2
  REPLY=""

  # `2>/dev/null` 写在 `< /dev/tty` 前面：重定向从左到右生效，反过来时那句
  # Device not configured 会直接打到屏幕上。
  if ! read -r REPLY 2>/dev/null < /dev/tty; then
    read -r REPLY || REPLY=""
  fi

  printf '%s' "$REPLY"
}

# 状态文件由本项目的安装程序生成，形状固定，所以用一个最小的取值器而不是引入 jq：
# 目标机器上通常没有 jq，而为一个自产的 JSON 引入依赖不成比例。
json_string() {
  sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" "$STATE_FILE" | head -1
}

# ⚠️ 这里用 -E（扩展正则）而不是基本正则里的 `\|`。BSD sed 不支持 `\|`，而它不报错，
# 只是**匹配不上** —— 实测在 macOS 上三个布尔值全都返回空串。空的后果是偏保守那一侧
# （Docker 不会被移除），所以不会造成破坏，但会让该删的一直删不掉。
json_bool() {
  sed -nE "s/.*\"$1\"[[:space:]]*:[[:space:]]*(true|false).*/\1/p" "$STATE_FILE" | head -1
}

# ---------------------------------------------------------------------------

if ! command -v docker >/dev/null 2>&1; then
  die "The docker command was not found."
fi

if docker info >/dev/null 2>&1; then
  DOCKER="docker"
elif sudo -n docker info >/dev/null 2>&1 || { command -v sudo >/dev/null 2>&1 && sudo docker info >/dev/null 2>&1; }; then
  DOCKER="sudo docker"
else
  die "Cannot reach the Docker daemon."
fi

HAVE_STATE="false"
if [ -f "$STATE_FILE" ]; then
  HAVE_STATE="true"
fi

APP_IMAGE=""
DB_IMAGE=""
VOLUMES=""
NETWORK=""
PREEXISTING="unknown"
INSTALLED_BY_US="false"
USER_ADDED="false"

if [ "$HAVE_STATE" = "true" ]; then
  APP_IMAGE=$(json_string appImage)
  DB_IMAGE=$(json_string dbImage)
  NETWORK=$(json_string network)
  PREEXISTING=$(json_bool preexisting)
  INSTALLED_BY_US=$(json_bool installedByUs)
  USER_ADDED=$(json_bool userAddedToGroup)
  VOLUMES=$(sed -n '/"volumes"/,/]/p' "$STATE_FILE" | sed -n 's/.*"\(icerya-space-install-[a-z-]*\)".*/\1/p')

  [ -n "$NETWORK" ] || NETWORK="icerya-space-install-net"
fi

# ---------------------------------------------------------------------------
# 一、摆出要删的东西，问一次
# ---------------------------------------------------------------------------
#
# 形状照 Apple 的 createinstallmedia：先一行陈述要动什么，再一行带 (Y) 的提问，
# 答完才开始跑进度。破坏性动作的现场必须在提问**之前**给出来 —— 先问再解释，等于
# 让人闭着眼睛答。

if [ "$HAVE_STATE" != "true" ]; then
  warn "No installation record was found ($STATE_FILE)."
  say "  Containers      remove by name: icerya-space-install-app, icerya-space-install-db"
  say "  Network         icerya-space-install-net"
  say "  Data volumes    kept. Their ownership cannot be confirmed without a record."
fi

DROP_VOLUMES="false"

# 提示里只列与使用者数据有关的卷。
#
# releases 是程序自己的版本槽，属于软件本体 —— 把它列进「我们要抹掉你的数据」那一句，
# 等于卸载软件的时候问使用者「要不要抹掉软件」，问的不是他能回答的事。它照样会被删，
# 只是不在这句提示里露面。
DATA_VOLUMES=""

for volume in $VOLUMES; do
  case "$volume" in
    *releases) continue ;;
  esac
  DATA_VOLUMES="$DATA_VOLUMES $volume"
done

if [ -n "$DATA_VOLUMES" ]; then
  # 卷名并进同一句，逗号分隔，各自用尖括号括起来。整句只有一遍 —— 按卷重复整句的
  # 写法就是两行几乎相同的话，读起来只剩噪音。
  names=""

  for volume in $DATA_VOLUMES; do
    if [ -z "$names" ]; then
      names="<$volume>"
    else
      names="$names, <$volume>"
    fi
  done

  say "To continue we need to erase the volume at iCerya Data $names."

  answer=$(ask "if you wish to continue type (Y) then press return: ")

  # 不是 Y 就终止。数据卷由卸载一并删除，不设保留分支 —— 想自己留下数据的人自行
  # 导出，导出方法不在这份程序的范围里。
  [ "$answer" = "Y" ] || die "Cancelled. Nothing was changed."

  DROP_VOLUMES="true"
fi

# ---------------------------------------------------------------------------
# 二、容器与网络
# ---------------------------------------------------------------------------

progress_next

if [ -f "$COMPOSE_FILE" ]; then
  $DOCKER compose --project-directory "$INSTALL_DIR" -f "$COMPOSE_FILE" down --remove-orphans >/dev/null 2>&1 || true
fi

# compose 文件可能已经不在了，或项目名对不上。按名称兜底，删不掉就跳过。
for name in icerya-space-install-app icerya-space-install-db; do
  if $DOCKER ps -aq --filter "name=^${name}\$" 2>/dev/null | grep -q .; then
    $DOCKER rm -f "$name" >/dev/null 2>&1 || true
  fi
done

$DOCKER network rm "$NETWORK" >/dev/null 2>&1 || true
info "Containers and network removed."

# ---------------------------------------------------------------------------
# 三、镜像
# ---------------------------------------------------------------------------

progress_next

if [ "$HAVE_STATE" = "true" ]; then
  for image in "$APP_IMAGE" "$DB_IMAGE"; do
    [ -n "$image" ] || continue
    # 按精确 tag 删除。不用 prune，不按名字模糊匹配 —— 同一台机器上可能有用户自己的
    # 镜像与本站的镜像名字相近。
    if $DOCKER image rm "$image" >/dev/null 2>&1; then
      info "  removed $image"
    else
      info "  $image not removed (already gone, or still in use)"
    fi
  done
else
  info "No record; skipped."
fi

# ---------------------------------------------------------------------------
# 四、数据卷
# ---------------------------------------------------------------------------

progress_next

# 删不删在第一节已经问过了（Apple 那个形状），此处只执行。
if [ "$HAVE_STATE" != "true" ]; then
  note "There is no installation record, so no data volume is removed."
  say "If these volumes all belong to this site, remove them yourself:"
  for volume in icerya-space-install-db-data icerya-space-install-uploads icerya-space-install-releases; do
    say "  $DOCKER volume rm $volume"
  done
fi

if [ "$DROP_VOLUMES" = "true" ]; then
  for volume in $VOLUMES; do
    if $DOCKER volume rm "$volume" >/dev/null 2>&1; then
      info "  removed $volume"
    else
      info "  $volume not removed (may still be in use)"
    fi
  done
fi

# ---------------------------------------------------------------------------
# 五、.env
# ---------------------------------------------------------------------------
#
# 单独处理，因为它取决于上一步的选择：卷保留而 .env 被删的话，数据库口令与主密钥
# 就丢了，而留下来的卷在没有主密钥时解不开已经加密的值。两者要一起留或一起走。

progress_next

ENV_BACKUP=""

if [ -f "$INSTALL_DIR/.env" ]; then
  if [ "$DROP_VOLUMES" = "true" ]; then
    rm -f "$INSTALL_DIR/.env"
    info "Configuration removed together with the data volumes."
  else
    # ⚠️ 不能直接覆盖已有的 env.backup。已有那一份多半才是与当前数据卷配套的口令
    # （上一轮卸载留下的），而覆盖之后再也找不回来 —— 数据卷里的库认的是旧口令，
    # 丢掉它等于那份数据永久打不开。实测踩过：一次失败的重装把 .env 写好之后，
    # 卸载把它覆盖到了 env.backup 上。
    target="$INSTALL_DIR/env.backup"
    n=2

    while [ -e "$target" ]; do
      target="$INSTALL_DIR/env.backup.$n"
      n=$((n + 1))
    done

    mv "$INSTALL_DIR/.env" "$target"
    ENV_BACKUP="$target"
    info "Configuration kept as $(basename "$target"), to be used with the data volumes."
  fi
fi

# ---------------------------------------------------------------------------
# 六、Docker
# ---------------------------------------------------------------------------

REMOVED_DOCKER="false"

if [ "$HAVE_STATE" = "true" ] && [ "$INSTALLED_BY_US" = "true" ] && [ "$PREEXISTING" = "false" ]; then
  progress_next

  other_containers=$($DOCKER ps -aq 2>/dev/null | grep -c . || true)
  other_images=$($DOCKER image ls -q 2>/dev/null | sort -u | grep -c . || true)

  if [ "$other_containers" -gt 0 ] || [ "$other_images" -gt 0 ]; then
    warn "This machine still has $other_containers containers and $other_images images."
    note "Removing Docker would take them with it. Skipped; Docker is left as it is."
  else
    info "Docker was installed by this program, and no other containers or images remain."
    printf '\n'
    answer=$(ask "Remove Docker as well? Type yes to remove it; any other input keeps it: ")

    if [ "$answer" = "yes" ]; then
      SUDO=""
      [ "$(id -u)" -eq 0 ] || SUDO="sudo"

      if command -v apt-get >/dev/null 2>&1; then
        $SUDO apt-get remove --purge -y docker-ce docker-ce-cli containerd.io \
          docker-buildx-plugin docker-compose-plugin docker-ce-rootless-extras >/dev/null 2>&1 || true
      elif command -v dnf >/dev/null 2>&1; then
        $SUDO dnf remove -y docker-ce docker-ce-cli containerd.io \
          docker-buildx-plugin docker-compose-plugin >/dev/null 2>&1 || true
      elif command -v zypper >/dev/null 2>&1; then
        $SUDO zypper --non-interactive remove docker docker-compose >/dev/null 2>&1 || true
      else
        warn "Unrecognised package manager. Remove Docker by hand."
      fi

      REMOVED_DOCKER="true"
      info "Docker removed."
      info "The image and container data directory /var/lib/docker was kept. Removing it"
      info "would take every image, container and volume on this machine with it."
    else
      info "Docker kept."
    fi
  fi
fi

if [ "$USER_ADDED" = "true" ]; then
  info "The current user is still in the docker group. Membership does not affect use, so it was left alone."
fi

# ---------------------------------------------------------------------------
# 七、安装目录
# ---------------------------------------------------------------------------

progress_next

if [ "$HAVE_STATE" = "true" ]; then
  rm -f "$STATE_FILE"
  rm -f "$INSTALL_DIR/$COMPOSE_FILE" "$INSTALL_DIR/README.txt" "$INSTALL_DIR/.env.example" "$INSTALL_DIR/uninstall.sh" 2>/dev/null || true

  if rmdir "$INSTALL_DIR" 2>/dev/null; then
    info "$INSTALL_DIR removed."
  else
    say "$INSTALL_DIR still holds other files, which were not removed:"
    ls -A "$INSTALL_DIR" 2>/dev/null | sed 's/^/  /' || true
  fi
else
  say "There is no installation record, so the install directory was not removed."
  note "Once you are sure, remove it yourself: rm -rf $INSTALL_DIR"
fi

# ---------------------------------------------------------------------------

break_progress

printf '%sFinished!%s\n' "$C_BOLD" "$C_RESET"

# 保留下来的东西只在啰嗦模式下列出来。数据卷是真的留下了，默认不列是可以的，
# 但排查时需要一眼看到哪些还在，所以留了 ICERYA_VERBOSE 这条路。
if [ "$DROP_VOLUMES" != "true" ]; then
  info ""
  info "Kept:"
  for volume in $VOLUMES; do
    info "  $volume"
  done
  [ -z "$ENV_BACKUP" ] || info "  $ENV_BACKUP"
  if [ -z "$VOLUMES" ] && [ "$HAVE_STATE" != "true" ]; then
    info "  (data volumes, if any)"
  fi
fi

if [ "$REMOVED_DOCKER" != "true" ]; then
  info ""
  info "Docker was kept."
fi
