#!/bin/sh
#
# ---------------------------------------------------------------------------
# icerya-space 的启动脚本 —— A/B 分区里负责「跑哪一版」的那一半。
# ---------------------------------------------------------------------------
#
# ── 为什么要有它 ────────────────────────────────────────────────────────────
#
# 站主想在后台点一下就把站升到新版本，并且**升坏了能退回去**。做法是把应用从镜像里
# 挪进一个命名卷，卷里放两个槽：
#
#   /app-releases/a     一版
#   /app-releases/b     另一版
#   /app-releases/current   一个文本文件，内容是 a 或 b
#
# 镜像里那一条不变：容器每次启动都跑这个脚本，脚本读 `current` 决定跑哪一版。
# 于是「换版本」就是改一个字节的文本，「回滚」就是把它改回去。
#
# ── 回滚靠「下一次启动」判，不靠同一进程里判 ────────────────────────────────
#
# 脚本最后 **exec** 掉 node —— 于是 node 是 PID 1，`docker stop` 的信号直达它、
# 优雅退出由它自己处理。代价是脚本再也拿不回控制权，所以判不了「这一版是不是起来
# 就倒了」。
#
# 判据挪到**下一次**启动：启动前先在 `boot` 里记下「这一版是什么时刻起来的」。
# 下次启动时若发现那一次活得不到 MIN_UPTIME 秒，就说明它起来就倒了 —— 翻回另一槽。
#
# 这样既保住了 PID 1 的干净信号处理，又能在容器重启时自己退回去。
#
# ⚠️ 只回滚**一次**（`rolled-back` 那面旗）。不设这面旗的话，两版都起不来时会
# 在两个槽之间来回翻，日志刷屏、真正的原因被埋掉。旗在**装新版本时**由更新逻辑清掉。
#
# ── ⚠️ 启动之后 cwd 会变成**槽目录** ───────────────────────────────────────
#
# 这个脚本不 `cd`，但那**不代表** cwd 会是 /app —— `server.js` 开头就是
# `process.chdir(__dirname)`，Next 的 standalone server 自己会切进它所在的目录。
#
# 于是两处拿 `process.cwd()` 定位的东西会指向槽里：
#
#   src/lib/services/storage.ts   storage/uploads 的落点
#   src/lib/env-file.ts           .env 的落点（后台「环境变量」那一页读它）
#
# 而上传卷挂在 `/app/storage/uploads`。
#
# ⚠️ **不处理的话，症状是升级之后所有图片 404，而库里那条记录还在** —— 看起来像
# 文件被删了。这一条是这次改动里唯一真的踩响过的（见下面 `link_shared`）。
#
# 所以每次启动往槽里放两条指回 /app 的链接。放在**启动时**而不是安装时，是为了
# 自愈：安装那一头漏了、或者哪个包把一个真的 storage 打了进去，下一次启动都会纠正。
# ---------------------------------------------------------------------------

set -eu

RELEASES="${RELEASES_DIR:-/app-releases}"
SEED="${SEED_DIR:-/opt/app-seed}"
MIN_UPTIME="${MIN_UPTIME_SECONDS:-15}"

BOOT_FILE="$RELEASES/boot"
CURRENT_FILE="$RELEASES/current"
ROLLBACK_FLAG="$RELEASES/rolled-back"

log() { echo "[entrypoint] $*"; }
die() { echo "[entrypoint] $*" >&2; exit 1; }

slot_ok() { [ -f "$RELEASES/$1/server.js" ]; }

other_slot() { if [ "$1" = "a" ]; then echo b; else echo a; fi; }

write_current() {
  # 先写临时文件再 mv —— 同一个文件系统上的 rename 是原子的。
  # 直接覆写的话，掉电或强杀那一刻会留下一个半截的文件，而启动脚本读不懂它。
  printf '%s\n' "$1" > "$CURRENT_FILE.tmp"
  mv "$CURRENT_FILE.tmp" "$CURRENT_FILE"
}

# 把一个**共享的运行时路径**接进某个目录：`link_shared "$SLOT_DIR" storage /app/storage`。
#
# ⚠️ 这几条链接是**承重**的，不是顺手加的。理由见文件头那段：server.js 会
# `process.chdir(__dirname)`，于是 `process.cwd()` 是槽目录，而 storage 与 .env
# 都是拿它定位的。少了 `storage` 那一条，上传的文件全 404 而库里记录还在。
#
# 每次启动都调一遍，所以它是**自愈**的：槽被更新替换掉、或者包里带了一个真的
# storage 目录，下一次启动都会纠正回来。
#
# 📌 承重的目录不止槽一个，所以第一个参数是父目录而不是写死 $SLOT_DIR：种子模式
# 也用同一套定位方式，而它的工作目录是种子树（见下面「零、一次性模式」）。
link_shared() {
  target="$1/$2"

  if [ -L "$target" ] && [ "$(readlink "$target")" = "$3" ]; then
    return
  fi

  # `rm -rf` 对符号链接只删链接本身，不会跟着删过去 —— 这一点正是这里要的。
  # 目录里若有个真的同名子目录，那多半是打包时打进去的，删掉：这两个都是**运行时
  # 数据**，不属于任何一版，跟着版本走会得到两份互不相干的上传目录。
  rm -rf "$target"
  ln -s "$3" "$target"
}

# 复制一整棵树，**保住权限位、不碰属主**。
#
# ⚠️ 不要用 `cp -a`。`-a` 含 `-p`，而 `-p` 会去 chown —— 容器里跑的是 nextjs
# （非 root），chown 一律失败，于是**每个文件**都往日志里打一行
# `cp: can't preserve ownership of ...: Operation not permitted`。几千行警告会把
# 真正的错误埋掉，而复制本身其实是成功的（它只是没改属主，而那正是我们要的）。
#
# tar 管道是这件事的标准写法：归档里带着权限位，解出来照做；属主只有 root 才动得了，
# 非 root 下它本来就不该动。`cd` 放在**子 shell** 里，免得污染当前目录 —— 这个脚本
# 后面还要靠 /app 那个工作目录（见文件头）。
copy_tree() {
  (cd "$1" && tar cf - .) | (cd "$2" && tar xf -)
}

read_current() {
  [ -f "$CURRENT_FILE" ] || return 1
  s=$(cat "$CURRENT_FILE" 2>/dev/null || true)
  case "$s" in
    a | b) slot_ok "$s" && { echo "$s"; return 0; } ;;
  esac
  return 1
}

# ---------------------------------------------------------------------------
# 零、一次性模式：数据库迁移、生成主密钥、写入种子数据
# ---------------------------------------------------------------------------
#
# 这几种模式**不进槽位那一套**，也不 exec 掉 node 去启动站点 —— 把容器当命令行工具
# 用，由安装脚本调用：
#
#     docker compose run --rm --no-deps app migrate
#     docker compose run --rm --no-deps app keygen
#     docker compose run --rm --no-deps app seed
#
# ── 为什么不放进启动路径 ───────────────────────────────────────────────────
#
# 迁移必须仍然是显式的一步。见 src/lib/db/schema-guard.ts 的文件头：应用永远不改
# schema。自动迁移会把该性质换掉，而改动既无日志也无回滚点。
#
# ── 迁移目录按这个顺序取 ───────────────────────────────────────────────────
#
#     MIGRATIONS_DIR       环境变量覆盖（特殊部署用）
#     <槽>/drizzle         有槽就用槽，那是应用接下来真正要跑的那一版
#     $SEED/drizzle        没有槽就用镜像里的种子
#
# ⚠️ 第三条是**全新安装第一次迁移**所走的路：此时版本卷还是空的、槽尚未铺开。种子
#    那一份与随后铺进槽 a 的那一份是同一棵树，两边不会分叉。
#
# ── 认不出的子命令必须报错 ─────────────────────────────────────────────────
#
# 落回「启动站点」的话，一次拼错的子命令会表现为「容器起来了、看起来什么都没发生」，
# 而 compose 里若哪天补了一个 `command:`，它会静默绕过槽位与回滚 —— 那正是本脚本被
# 写成 ENTRYPOINT 而不是 CMD 要防的事。所以这里显式拒绝。
# ---------------------------------------------------------------------------
case "${1:-}" in
  "")
    ;;
  migrate)
    [ -f /opt/ops/ops.mjs ] || die "镜像中缺少 /opt/ops/ops.mjs，不支持 migrate 子命令。"

    if [ -n "${MIGRATIONS_DIR:-}" ]; then
      MIGRATE_FROM="$MIGRATIONS_DIR"
    else
      SLOT_FOR_MIGRATE=$(read_current || true)

      if [ -n "$SLOT_FOR_MIGRATE" ]; then
        MIGRATE_FROM="$RELEASES/$SLOT_FOR_MIGRATE/drizzle"
      else
        MIGRATE_FROM="$SEED/drizzle"
      fi
    fi

    log "迁移：使用 $MIGRATE_FROM"
    exec node /opt/ops/ops.mjs migrate "$MIGRATE_FROM"
    ;;
  keygen)
    [ -f /opt/ops/ops.mjs ] || die "镜像中缺少 /opt/ops/ops.mjs，不支持 keygen 子命令。"
    exec node /opt/ops/ops.mjs keygen
    ;;
  seed)
    # 产物住在种子树里而不是 /opt/ops：sharp 无法打进产物，只能沿种子树的
    # node_modules 在运行期解析，理由见 Dockerfile 里那一处 COPY。
    SEED_TOOL="$SEED/tools/seed.mjs"
    [ -f "$SEED_TOOL" ] || die "镜像中缺少 $SEED_TOOL，不支持 seed 子命令。"

    # 上传目录接进种子树。
    #
    # ⚠️ 少了这一条，种子会把示例照片写进容器自己的文件系统，而那个容器是
    #    `run --rm` 起的，退出即销毁 —— 库里那几行 media 记录还在，文件却没了，
    #    表现成照片页坏掉。实测踩过。
    #
    # 定位方式与跑站点时一致：storage 的落点是 process.cwd() 下的 storage/uploads
    # （见 src/lib/services/storage.ts），而种子要读的示例图片在 public/images 下，
    # 两者都以 cwd 为起点，所以工作目录只能是种子树本身。
    link_shared "$SEED" storage /app/storage

    cd "$SEED"
    exec node "$SEED_TOOL"
    ;;
  *)
    die "不认识的子命令「$1」。可用的是 migrate、keygen 与 seed。"
    ;;
esac

mkdir -p "$RELEASES/meta" "$RELEASES/tmp"

# ---------------------------------------------------------------------------
# 一、两个槽都是空的：从镜像里那份种子铺出槽 a
# ---------------------------------------------------------------------------
#
# 镜像里带着一份构建产物（`/opt/app-seed`），它**不是**跑起来的那一份 —— 它只是
# 让一个全新的卷能起来。铺完就不再用了。
#
# 没有它的话，一个空卷 + 一次网络不通 = 一个起不来的站，而那种故障最难查：
# 容器日志里只有一句「没有可用的版本」。
# ---------------------------------------------------------------------------
if ! slot_ok a && ! slot_ok b; then
  [ -d "$SEED" ] || die "两个槽都是空的，而镜像里没有种子（$SEED）。镜像构建有问题。"

  log "两个槽都是空的，从镜像种子铺槽 a"
  mkdir -p "$RELEASES/a"
  copy_tree "$SEED" "$RELEASES/a"
  write_current a
fi

# ---------------------------------------------------------------------------
# 一之二、强制重铺 —— 给发布脚本用（2026-09-18 加）
# ---------------------------------------------------------------------------
#
# 发布脚本在 `up` 之前往版本卷里放一个 `.reseed` 标记，这里就**只重铺当前那个槽**。
#
# ⚠️ **为什么不是「删掉整个版本卷」**：删卷会把**另一个槽**也带走，而那是回滚的
#    目标 —— 新版起不来时要退回去的那一份。只铺当前槽，回滚还留着。
#
# ⚠️ **它必须是一次性的**：铺完就把标记删掉。留着的话容器每次重启都重铺一次，
#    而应用内更新刚装好的那一槽会被覆盖回镜像里那份 —— 那就把更新本身弄坏了。
#
# ⚠️ 没有这个开关之前，换新代码只能靠删卷或走应用内更新，而发布脚本走的
#    `up -d --build` **换不动槽**（产物在卷里、不在镜像里）——
#    它却会报「容器已起 · 站点 HTTP 200」。那件事见 co-work.md「🚢」。
if [ -f "$RELEASES/.reseed" ]; then
  TARGET=$(read_current || true)
  case "$TARGET" in
    a | b) ;;
    *) TARGET=a ;;
  esac

  if [ -d "$SEED" ]; then
    log "发现重铺标记：把槽 $TARGET 从镜像种子重铺"
    rm -rf "$RELEASES/$TARGET"
    mkdir -p "$RELEASES/$TARGET"
    copy_tree "$SEED" "$RELEASES/$TARGET"
    write_current "$TARGET"
  else
    log "⚠️ 有重铺标记，但镜像里没有种子（$SEED）—— 跳过重铺"
  fi

  rm -f "$RELEASES/.reseed"
fi

# ---------------------------------------------------------------------------
# 二、定下这一轮跑哪个槽
# ---------------------------------------------------------------------------
SLOT=$(read_current || true)

if [ -z "$SLOT" ]; then
  # 指针丢了或指向一个不存在的槽。挑一个真的还在的 —— 指针是文件，谁都能改坏它，
  # 而这里不该因此起不来。
  if slot_ok a; then
    SLOT=a
  elif slot_ok b; then
    SLOT=b
  else
    die "指针与两个槽都对不上，没有可跑的版本。"
  fi

  log "指针不可用，改用槽 $SLOT"
  write_current "$SLOT"
fi

# ---------------------------------------------------------------------------
# 三、上一次启动是不是刚起来就倒了
# ---------------------------------------------------------------------------
if [ -f "$BOOT_FILE" ]; then
  PREV_SLOT=$(cut -d' ' -f1 "$BOOT_FILE" 2>/dev/null || echo '')
  PREV_AT=$(cut -d' ' -f2 "$BOOT_FILE" 2>/dev/null || echo '0')

  case "$PREV_AT" in
    '' | *[!0-9]*) PREV_AT=0 ;;
  esac

  NOW=$(date +%s)
  AGE=$((NOW - PREV_AT))

  if [ "$PREV_SLOT" = "$SLOT" ] && [ "$PREV_AT" -gt 0 ] && [ "$AGE" -lt "$MIN_UPTIME" ]; then
    OTHER=$(other_slot "$SLOT")

    if [ -f "$ROLLBACK_FLAG" ]; then
      # 已经退过一次了。再退就是来回翻 —— 让它留在这一版上，把日志腾出来给人看。
      log "槽 $SLOT 又只活了 ${AGE}s，但已经回滚过一次，不再退。留在这里。"
    elif slot_ok "$OTHER"; then
      log "槽 $SLOT 只活了 ${AGE}s（不到 ${MIN_UPTIME}s），翻回槽 $OTHER"
      write_current "$OTHER"
      SLOT="$OTHER"
      : > "$ROLLBACK_FLAG"
    else
      log "槽 $SLOT 只活了 ${AGE}s，而另一个槽没有可跑的东西，无处可退。"
    fi
  fi
fi

# ---------------------------------------------------------------------------
# 四、跑
# ---------------------------------------------------------------------------
#
# ⚠️ 工作目录保持 /app（镜像里的 WORKDIR），**不要 cd 进槽**。理由见文件头。
# ---------------------------------------------------------------------------
SLOT_DIR="$RELEASES/$SLOT"
META="$RELEASES/meta/$SLOT.json"

link_shared "$SLOT_DIR" storage /app/storage
link_shared "$SLOT_DIR" .env /app/.env

if [ -f "$META" ]; then
  log "启动槽 $SLOT：$(cat "$META")"
else
  log "启动槽 $SLOT（没有版本记录，多半是首次启动）"
fi

printf '%s %s\n' "$SLOT" "$(date +%s)" > "$BOOT_FILE"

exec node "$SLOT_DIR/server.js"
