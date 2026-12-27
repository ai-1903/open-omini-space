import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

/**
 * Postgres connection — created lazily, and without the `server-only` guard.
 *
 * Two deliberate choices, both load-bearing:
 *
 * 1. **Lazy.** `next build` imports this module while collecting page data,
 *    but a build machine has no database credentials and should not need any.
 *    Creating the client eagerly would make the import itself throw, failing
 *    the build. Deferring to first use moves that requirement to query time,
 *    which `connection()` in db-status.tsx already keeps out of the build.
 *
 * 2. **No `server-only`.** That guard throws outside the React Server
 *    Components runtime, which would break the plain-Node `seed.ts` script.
 *    `index.ts` re-exports this behind the guard for app code.
 */

type Db = PostgresJsDatabase<typeof schema>;

/**
 * Next.js re-evaluates modules on every hot reload. Without this cache each
 * edit would open a fresh pool and exhaust Postgres connections within minutes,
 * so the client is stashed on `globalThis` **outside production**.
 */
const globalForDb = globalThis as unknown as {
  pgClient: ReturnType<typeof postgres> | undefined;
  pgDb: Db | undefined;
};

/**
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这里必须**同时**看两个地方，否则正式构建会每隔一次查询就开一个新池
 * ══════════════════════════════════════════════════════════════════════════
 * 2026-09-11 站主在正式构建里撞到的：登录之后退出登录 → `revalidatePath("/", "layout")`
 * 重渲染整个布局 → 几十次查库 → **撞穿 Postgres 的 `max_connections`（100）**，
 * 报 `53300 sorry, too many clients already`。浏览器上看到的是 Next 摘要化的
 * 「A server error occurred」，刷新无效（每次刷新又是一批新池）。
 *
 * 根因是这一段曾经的写法：
 *
 *     if (globalForDb.pgDb) return globalForDb.pgDb;   // 只查 globalThis
 *     …
 *     if (process.env.NODE_ENV !== "production") {
 *       globalForDb.pgDb = instance;                   // 只在非生产写进去
 *     }
 *
 * 两句合起来的效果是：**生产环境下缓存永远读不到**（没人往里写），于是 `init()` 每次都
 * 走到最后新建一个 `postgres()` 池。而 `db` 是个 Proxy —— 下面 `get` 陷阱**每次属性访问
 * 都调 `init()`**，所以每执行一次 `db.select(...)` 就多一个最多 10 条连接的池，且从不关闭。
 *
 * **为什么它只在正式环境出现**：开发环境会往 globalThis 里写，而那个缓存恰好是 HMR
 * 需要的（模块被重新求值，模块作用域的东西会丢，globalThis 不会）。所以 dev 一切正常，
 * 症状只在 `NODE_ENV=production` 下冒出来 —— 这正是它藏了这么久的原因。
 *
 * 现在的判据是「**任一**缓存里有就用它」：模块作用域的变量在正式环境里稳定（没有 HMR），
 * 而 globalThis 兜住开发环境的模块重求值。
 */
function init(): Db {
  const cached = activeDb ?? globalForDb.pgDb;
  if (cached) return cached;

  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. Copy .env.example to .env and restart.",
    );
  }

  const client = postgres(connectionString, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,

    /*
      ══════════════════════════════════════════════════════════════════════
       jsonb 由谁解析：只能有一个人
      ══════════════════════════════════════════════════════════════════════
      postgres.js 默认会把 jsonb（oid 3802）与 json（114）从文本解析成 JS 值
      （`types.json` 那条内置规则，`parse: x => JSON.parse(x)`）。

      而 drizzle 的 jsonb 列映射**也要**解析一次：

          mapFromDriverValue(value) {
            if (typeof value === "string") { try { return JSON.parse(value) } catch { return value } }
            return value;
          }

      两者叠在一起就多解析了一层。对**对象/数组**无害（第一次解析之后已经是个对象，
      第二次那行 `return value` 直接放过），但对**字符串**是改类型：

          写入  JSON.stringify("123123123")  →  PG 里是 jsonb 字符串
          读取  postgres.js 解析 → JS 字符串 "123123123"
                drizzle 看到 typeof === "string" → 又 JSON.parse → 数字 123123123

      那句 `catch { return value }` 决定了影响面：**只有内容恰好是合法 JSON 的字符串**
      会被改类型。`"true"` → 布尔、`"null"` → null、`"[1,2]"` → 数组；而 `My Site`、
      `0x4AAAA…`、`2026-09-11` 原样返回 —— 所以它平时完全看不出来。

      改类型之后的症状是**无声的**：`services/settings.ts` 的 `resolveValue` 判据是
      「值的类型 === 兜底值的类型」，兜底是字符串而值回来是数字，于是每一次读取都静默
      返回默认值。站主把站点标题填成 `2026` 就会看到「保存成功但前台没变」。

      ── 修法：让驱动层别解析 ─────────────────────────────────────────────
      下面这条规则把 3802/114 的 parser 换成一个恒等函数，**原样交出数据库发来的 JSON
      文本**，于是 drizzle 那次 `JSON.parse` 成为唯一的一次。

      `user.parsers` 的优先级见 postgres.js 的 `mergeUserTypes` —— 它是
      `Object.assign({}, parsers, user.parsers)`，所以这里能覆盖掉内置的那条。

      ── 为什么 `serialize` 也写一遍 ───────────────────────────────────────
      **写路径必须一动不动。** 给它的语义与内置的 `types.json` 逐字相同
      （`JSON.stringify`），所以注册出来的 serializer 与原来那个是同一个行为；
      这里写出来只是因为 postgres.js 的 `PostgresType` 类型要求四个字段都在。

      ⚠️ 动这条规则时，**对象/数组型的 jsonb 列才是会受伤的那一侧**：`dev_snapshot.rows`、
      `articles.custom_banner`、`moments.link_card` 今天能读对，靠的正是被换掉的这一次
      解析。所以改完必须跑 `scripts/probe-settings-value-types.ts` 的第 3 节。
    */
    types: {
      jsonRawText: {
        to: 3802,
        from: [114, 3802],
        serialize: (value: unknown) => JSON.stringify(value),
        parse: (raw: string) => raw,
      },
    },
  });

  const instance = drizzle(client, { schema });

  if (process.env.NODE_ENV !== "production") {
    globalForDb.pgClient = client;
    globalForDb.pgDb = instance;
  }

  /*
    模块作用域这一份是**正式环境唯一生效的那个缓存**（见 `init()` 上面那段）。
    `activeClient` 同时让 `closeDb()` 能够到真正打开的那个池 —— 在正式环境里
    globalThis 那条路是空的。
  */
  activeClient = client;
  activeDb = instance;

  return instance;
}

/*
  这两个是**模块作用域**的单例。它们与上面的 `globalForDb` 是两条并行的路：
模块作用域的这条在正式环境稳定（没有 HMR），globalThis 那条兜开发环境的模块重求值。
两条都要写、两条都要读 —— 只写一条读另一条，就是 2026-09-11 那个正式的连接耗尽。
*/
let activeClient: ReturnType<typeof postgres> | undefined;
let activeDb: Db | undefined;

/**
 * A stand-in that initialises the real connection on first property access, so
 * `db.select()` behaves identically to a directly-constructed instance.
 */
export const db: Db = new Proxy({} as Db, {
  get(_target, property, receiver) {
    return Reflect.get(init() as object, property, receiver);
  },
  has(_target, property) {
    return Reflect.has(init() as object, property);
  },
});

/** Closes the pool. Scripts must call this or Node will not exit. */
export async function closeDb() {
  await activeClient?.end();
  activeClient = undefined;
  // 两条缓存都要清，否则下一次 `init()` 会拿到一个已经 end() 过的池。
  activeDb = undefined;
  globalForDb.pgClient = undefined;
  globalForDb.pgDb = undefined;
}

export { schema };
