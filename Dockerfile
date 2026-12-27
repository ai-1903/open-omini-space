# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# icerya-space — multi-stage image
#
#   target: dev     hot-reloading dev server (used by docker-compose.yml)
#   target: runner  minimal standalone production image
# ---------------------------------------------------------------------------

FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

# `corepack enable` 只装一个转发器：`pnpm` 第一次被调用时，corepack 才按 `package.json`
# 的 `packageManager` 联网取 pnpm 本体。那份产物落在**调用它的那一层**里 —— `deps` 层取过
# 一次，而 `builder` 是 `FROM base`（不继承 `deps` 的层），于是 `pnpm build` 处又要再取一次。
# 网络一抖，整包构建就停在那一行。
#
# 在 `base` 层一次装好，后面每个阶段直接复用。版本与 `package.json` 的 `packageManager`
# 一致（11.18.0）；对不上时 corepack 会按 manifest 再取一次，所以两处要一起改。
ARG PNPM_VERSION=11.18.0
RUN corepack enable \
 && corepack prepare "pnpm@${PNPM_VERSION}" --activate
WORKDIR /app

# --- dependencies ----------------------------------------------------------
# Only the manifests are copied, so this layer is cached until deps change.
#
# ⚠️ **`package.json` 里带着版本号，所以每次发布都会让这一层失效重跑。**
# 这不是能靠调整 COPY 顺序绕开的 —— `pnpm install` 需要那份 manifest。
#
# 因此这一层快不快，取决于 `--prefer-offline`：
#
#   - **不带它**：pnpm 会去 registry 逐个校验每个包的元数据。包本身全在下面的
#     store 缓存里（日志写着 `reused 781, downloaded 0`），但那些请求在
#     OrbStack 里要 25–58 秒一个，实测 **11 分 55 秒**，还夹着
#     `error (23)` 与 `UND_ERR_SOCKET` 重试（OrbStack 的 VM 不走宿主 VPN）。
#   - **带它**：元数据也在本地缓存里时就不发那个请求。同样的 lockfile 实测
#     **14.5 秒**。
#
# 它只影响「从哪里取元数据」，不改变解析结果：`--frozen-lockfile` 仍然保证装出来
# 的东西与 lockfile 逐字节一致，缺包时照样回源下载。
#
# 判据：这一层的日志里 `reused N, downloaded 0` 且秒级完成 = 生效了；
# 若又出现成片的 `Request took 25000ms`，说明缓存被清了（见 co-work 坑 39）。
FROM base AS deps
#
# ⚠️ **`patches` 必须一起复制。** 有依赖带 pnpm 补丁时（`pnpm-workspace.yaml` 的
# `patchedDependencies`），`pnpm install` 会去读那些补丁文件；少了它们这一步直接
# 以 ENOENT 失败，而**宿主上看不出来** —— 补丁就在磁盘上，本机装得好好的。
#
# 2026-09-15 撞到：`@haklex/rich-headless` 带了一个补丁，正式镜像构建报
# `ENOENT: no such file or directory, open '/app/patches/...patch'`。
# 判据：**加了带补丁的依赖之后，一定要跑一次正式构建**，别只在本机验。
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prefer-offline

# --- sharp 的平台二进制 -----------------------------------------------------
# 线上实测：产物里 sharp 存在，却报
#   Could not load the "sharp" module using the linuxmusl-x64 runtime
# 于是相册那条路整条不通（后台报「这张图处理不了」）。
#
# 根因是 pnpm 把 @img/sharp-linuxmusl-x64 解包进了 .pnpm，却没有链接到 sharp 的解析
# 路径下：.pnpm/sharp@0.35.4_.../node_modules/@img 并不存在。sharp 因此找不到自己平台
# 的二进制。本地 pnpm install 不出现，所以本机怎么试都正常。
#
# 修法是把那些目录展平到顶层 node_modules/@img —— Node 从 sharp 那一层向上查找时会
# 命中这里，不论它被复制成哪一份（Next 会把 sharp 另存为 .next/node_modules/sharp-<哈希>）。
#
# ⚠️ 这属于绕过 pnpm 的链接，不是根治。根治要么查清那次安装为何不链（与
# --frozen-lockfile 及缓存 store 的平台判定有关），要么改用别的包管理器。在此之前的
# 事实是：不补这一步，生产镜像里的 sharp 就是加载不了。
RUN set -eux; \
    mkdir -p /app/node_modules/@img; \
    for dir in /app/node_modules/.pnpm/@img+*/node_modules/@img/*; do \
      [ -e "$dir" ] || continue; \
      cp -aL "$dir" /app/node_modules/@img/; \
    done; \
    ls -1 /app/node_modules/@img

# --- ops tool deps ---------------------------------------------------------
# `migrate` 与 `keygen` 两个一次性动作所需要的依赖。
#
# ⚠️ **不能直接 COPY 顶层两个符号链接。** pnpm 的 node_modules 中 `drizzle-orm` 与
# `postgres` 都链进 `.pnpm/<条目>/node_modules/`，而 `COPY` 对符号链接是照着拷、不跟
# 过去 —— 拷进镜像的是一条悬空的链，要到容器里执行 `node /opt/ops/ops.mjs` 那一刻才
# 报错。与 `COPY patches ./patches` 是同一类坑，只是更深一层：前者炸在构建期，
# 本次炸在运行期。
#
# 所以在这一层用 `cp -aL` **展平**成一份普通的 node_modules。展平能成立是有依据的：
# 这两个包都没有运行时依赖（两者的 package.json 中都没有 dependencies 一项），而
# postgres-js 那条路上唯一的裸 import 就是 `postgres` 本身。
#
# 再删掉 .map 与 .d.ts：16 MB 里那两样占 11.5 MB，运行期一个都用不到。删完约 4.5 MB，
# 相对 394 MB 的镜像可以忽略。
FROM deps AS ops-deps
RUN mkdir -p /ops/node_modules \
 && cp -aL /app/node_modules/drizzle-orm /ops/node_modules/drizzle-orm \
 && cp -aL /app/node_modules/postgres     /ops/node_modules/postgres \
 && find /ops/node_modules -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.cts' -o -name '*.d.mts' \) -delete
COPY --chown=root:root docker/ops.mjs /ops/ops.mjs

# --- development -----------------------------------------------------------
FROM base AS dev
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
EXPOSE 3000
CMD ["pnpm", "dev", "--hostname", "0.0.0.0", "--port", "3000"]

# --- build -----------------------------------------------------------------
FROM base AS builder
ENV NEXT_TELEMETRY_DISABLED=1

# 发行通道：insider 内部测试版，其余一律按正式版算。语义只有一处，在
# src/lib/channel.ts，这里只负责把构建参数递进环境。
#
# ⚠️ 它是**构建期**的输入而不是运行期的配置，所以写在 builder 这一层。next.config.ts
# 的 env 段在 next build 时就把取值原地替换进产物，service 起来之后改环境变量没有
# 任何作用 —— 那正是这里要的：通道是产物的属性，部署时改不了。
#
# 📌 不给默认值，缺省即空串，走 stable 那一侧。这个方向是刻意的：忘了传，出来的是
# 正式版（无害，重构建一次即可）；反过来若默认 insider，一次疏忽就把内测产物当正式
# 版发了出去，而内测版未激活时全站 403。
ARG APP_CHANNEL
ENV APP_CHANNEL=$APP_CHANNEL

# AI 模块开关：正式构建留空即排除；内测通道留空时由 next.config.ts 默认为携带。
# 教育、高级、特别版显式传 --build-arg AI_MODULE=1。空值按未指定处理，不当作关闭。
#
# 与 APP_CHANNEL 同为构建期输入：取值在 next build 时就替换进产物，service
# 起来之后改环境变量无效。
ARG AI_MODULE
ENV AI_MODULE=$AI_MODULE

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# 种子的单文件捆绑，供安装器在一次性容器里执行（见 docker/entrypoint.sh 的 seed）。
#
# 站点产物里不含 src，而种子要写八类数据、依赖完整的模块图。打成一个文件后随镜像走，
# 安装器只需一条 docker 命令。
#
# 放在 pnpm obfuscate 之前：该步骤会重写 src，别名指向的桩文件随之失效。
#
# external 与 alias 不能对同一前缀同时使用。实测通配的 external 优先于别名，于是
# next/cache 与 next/headers 被原样留在产物里，而 standalone 产物中的 next 包只剩
# dist，解析不了上述子路径。故以桩替代。
RUN mkdir -p /ops \
 && ./node_modules/.bin/esbuild src/lib/db/seed.ts \
      --bundle --platform=node --format=esm --target=node24 \
      --conditions=react-server --log-limit=0 \
      --external:sharp --external:pg-native \
      --alias:next/cache=./docker/seed-stubs/next-cache.mjs \
      --alias:next/headers=./docker/seed-stubs/next-headers.mjs \
      --banner:js='import{createRequire as __cr}from"module";const require=__cr(import.meta.url);' \
      --outfile=/ops/seed.mjs

RUN pnpm build && pnpm obfuscate

# --- release seed ----------------------------------------------------------
# 一份**可以直接跑**的产物树：standalone 的 server.js 与 node_modules、它要的
# .next/static、以及 public/。
#
# ⚠️ 单独攒成一层而不是直接 COPY 进 runner，是因为 runner 里那份是**种子，不是
# 跑起来的那一份**（见下）。而这四个 COPY 的落点与顺序照旧 —— 换的只是它们落到
# 哪里。
FROM builder AS release
RUN mkdir -p /seed \
 && cp -a /app/.next/standalone/. /seed/ \
 && mkdir -p /seed/.next \
 && cp -a /app/.next/static /seed/.next/static \
 && cp -a /app/public /seed/public

# ⚠️ **这里刻意没有 `cp -a /app/drizzle /seed/drizzle`。**
#
# 2026-09-18 加过一行，它把 51 个迁移文件变成了 102 个 —— 因为
# `cp -a SRC DEST` 在 DEST 已存在时会把 SRC **拷进** DEST 里，于是产物里出现了
# `/seed/drizzle/drizzle/meta` 那一层嵌套。打包脚本按后缀数 `.sql` 的文件数，
# 当场拦下了这个包。
#
# 根因是那行本来就多余：**`.next/standalone` 里已经带着 `drizzle/`**。
# 实测证据（2026-09-18，`docker build --target builder`）：
#
#   .next/standalone/drizzle/0000_big_imperial_guard.sql  …  共 51 个
#
# 它不在 `.nft.json` 的追踪清单里 —— 是被 Next 那一层**广泛复制**捎进去的，
# 与 `storage/` 和 `.env` 同一个来源（那两样也正是这里要 exclude 掉的原因，
# 见 next.config.ts 里 `outputFileTracingExcludes` 那一段）。
#
# 📌 判据：要确认 `drizzle/` 在产物里，看的应该是 **`/seed/drizzle` 里有没有
# `meta/_journal.json`**，而不是「我有没有 COPY 它」。上一次就是把这个判据搞反了 ——
# 我 `ls` 到了文件，就以为是自己那行起作用，其实它们是 standalone 本来就带的。

# --- production ------------------------------------------------------------
FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# ⚠️ `--ingroup nodejs` 不能省。不带它时 Alpine 的 adduser 会把用户放进默认的
# `nogroup`（gid 65533），于是进程的组不是 1001 —— 而安装器给 `.env` 设的正是
# 「组 1001 可读」（宿主用户持有属主、容器靠组读，两边都要能读）。实测症状是容器里
# `id` 显示 gid=65533、`.env` 读不到、启动时打一行
# `Failed to load env from .env  EACCES`。
RUN addgroup --system --gid 1001 nodejs \
 && adduser  --system --uid 1001 --ingroup nodejs nextjs

# ══════════════════════════════════════════════════════════════════════════
#  跑起来的那一份在**卷**里，不在镜像里
# ══════════════════════════════════════════════════════════════════════════
#
# 站主要能在后台点一下就把站升到新版本，升坏了还要能退回去。做法是 A/B 两个槽：
# `/app-releases/a` 与 `/app-releases/b`，`/app-releases/current` 记着现在跑哪个。
# 换版本 = 改那一个字节，回滚 = 改回去。
#
# 于是镜像里这一份**不参与运行**，它只是**种子**：一个全新的卷第一次启动时，
# `docker/entrypoint.sh` 把它铺进槽 a。没有它的话，空卷 + 一次网络不通就得到一个
# 起不来的站，而那种故障最难查 —— 日志里只有一句「没有可用的版本」。
#
# ⚠️ 因此 `server.js` 不再在 `/app` 下，**但工作目录仍然是 `/app`**（上面 base 段
# 的 WORKDIR）。入口脚本刻意不 `cd` 进槽目录：`src/lib/services/storage.ts` 与
# `src/lib/env-file.ts` 都拿 `process.cwd()` 定位，而上传卷挂在
# `/app/storage/uploads`。cd 进去会让上传目录变成 `<槽>/storage/uploads` ——
# 症状是升级之后所有图片 404，而库里的记录还在，看起来像文件被删了。
#
# 📌 主构建（`pnpm build`）那一条路完全没变，变的只是产物落到镜像的哪里。
COPY --from=release --chown=nextjs:nodejs /seed /opt/app-seed
COPY --chown=root:root docker/entrypoint.sh /usr/local/bin/entrypoint.sh

# 一次性管理动作（数据库迁移、生成主密钥）。**不是启动路径的一部分** —— 由安装脚本以
# `docker compose run --rm --no-deps app migrate` 调用，执行完即退出。见
# `docker/entrypoint.sh` 开头的说明。
#
# 放在同一个镜像里而不是另做一个工具镜像：迁移工具与站点跑的是同一棵树里的
# `drizzle/`，一次构建就保证了「工具执行的迁移」与「应用需要的迁移」是同一份字节，
# 不可能分叉。
COPY --from=ops-deps --chown=root:root /ops /opt/ops

# 种子捆绑，由 builder 段烘出。
#
# 落点在种子树内部而不是 /opt/ops，这一点是承重的：sharp 是原生模块，无法打进产物，
# 只能在运行期解析。而 ESM 解析裸模块名看的是**导入文件所在目录**，不是工作目录，
# 所以产物必须住在 /opt/app-seed 之下，才能沿 /opt/app-seed/node_modules 找到 sharp。
COPY --from=builder --chown=nextjs:nodejs /ops/seed.mjs /opt/app-seed/tools/seed.mjs

# Runtime uploads live here, outside `public/` (see src/lib/services/storage.ts).
#
# ⚠️ This RUN is load-bearing, and it must stay **before** `USER nextjs`:
#   - it has to run as root for the chown to mean anything;
#   - a named volume mounted at a path that does not exist in the image gets an
#     empty mountpoint created by Docker and owned by **root**, so the nextjs
#     user cannot write into it. Uploads then fail with a clean log.
#
# `/app-releases` 是同一条理由的第二个例子 —— 而且更要紧：它是应用**写**的那个卷
# （更新时往非当前槽里解包、改 current 指针），属主不对的话升级会在解包那一步
# 失败，而站点本身看着一切正常。
RUN mkdir -p /app-releases /app/storage/uploads \
 && chown -R nextjs:nodejs /app-releases /app/storage \
 && chmod +x /usr/local/bin/entrypoint.sh

USER nextjs
EXPOSE 3000

# ⚠️ 是 ENTRYPOINT 不是 CMD：这一条不能被 compose 里的 `command:` 顶掉，
# 顶掉之后就绕过了槽位与回滚，容器会去找一个不存在的 `/app/server.js`。
# 要覆盖它得显式写 `entrypoint:`，那是明知故犯才做的事。
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
