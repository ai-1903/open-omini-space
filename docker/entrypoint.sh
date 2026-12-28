#!/bin/sh
#
# Open Omini Space Community 启动脚本。
#
# 社区版采用标准 Docker 镜像覆盖升级模式，直接运行镜像内置产物（/opt/app-seed），
# 不使用持久化 A/B 版本卷，也不内置在线热更新。
#
# 一次性子命令：
#   docker compose -f docker-compose.prod.yml run --rm --no-deps app migrate
#   docker compose -f docker-compose.prod.yml run --rm --no-deps app keygen
#   docker compose -f docker-compose.prod.yml run --rm --no-deps app seed

set -eu

SEED="${SEED_DIR:-/opt/app-seed}"

log() { echo "[entrypoint] $*"; }
die() { echo "[entrypoint] $*" >&2; exit 1; }

link_shared() {
  target="$1/$2"
  if [ -L "$target" ] && [ "$(readlink "$target")" = "$3" ]; then
    return
  fi
  rm -rf "$target"
  ln -s "$3" "$target"
}

case "${1:-}" in
  "")
    [ -f "$SEED/server.js" ] || die "镜像中缺少 $SEED/server.js。"
    link_shared "$SEED" storage /app/storage
    link_shared "$SEED" .env /app/.env
    log "启动 Open Omini Space Community ($SEED/server.js)"
    exec node "$SEED/server.js"
    ;;
  migrate)
    [ -f /opt/ops/ops.mjs ] || die "镜像中缺少 /opt/ops/ops.mjs，不支持 migrate 子命令。"
    MIGRATE_FROM="${MIGRATIONS_DIR:-$SEED/drizzle}"
    log "迁移：使用 $MIGRATE_FROM"
    exec node /opt/ops/ops.mjs migrate "$MIGRATE_FROM"
    ;;
  keygen)
    [ -f /opt/ops/ops.mjs ] || die "镜像中缺少 /opt/ops/ops.mjs，不支持 keygen 子命令。"
    exec node /opt/ops/ops.mjs keygen
    ;;
  seed)
    SEED_TOOL="$SEED/tools/seed.mjs"
    [ -f "$SEED_TOOL" ] || die "镜像中缺少 $SEED_TOOL，不支持 seed 子命令。"
    link_shared "$SEED" storage /app/storage
    cd "$SEED"
    exec node "$SEED_TOOL"
    ;;
  *)
    die "不认识的子命令「$1」。可用的是 migrate、keygen 与 seed。"
    ;;
esac
