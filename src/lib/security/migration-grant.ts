import "server-only";

import { cookies } from "next/headers";

import { openValue, sealValue } from "@/lib/keyring";

/*
  「刚解锁」凭据。

  --- 其解决的是什么 ---

  迁移是一个特权动作（会把库里的旧明文加密掉），而锁定态下无后台会话 ——
  解锁路径刻意不要求登录，否则「站点被锁了一夜、管理员会话过期」会变成一块砖。
  所以凭据不能是会话，只能是「刚刚证明过持有恢复密钥」此事本身。

  解锁成功时种下本枚 cookie，迁移动作要求其；用掉之后立刻清掉。

  --- 为什么是 10 分钟，以及过期为什么不会变成砖 ---

  10 分钟够管理员从解锁页走到更新页并按下按钮，短到「一台没人管的浏览器」不会长期
  带着一枚特权凭据。

  过期不会把站点锁死：更新页发现凭据不在时，会把管理员送回解锁页重新证明一次
  持有恢复密钥（见该页与解锁动作里的该段）。也就是说，有效期的代价是「再输一次
  密钥」，而不是「再也进不去」。
*/

/** cookie 名。界面与服务端共用该常量，改名只改一处。 */
export const MIGRATION_COOKIE = "butterfly_migration";

/** 凭据有效期。理由见文件头。 */
export const MIGRATION_GRANT_TTL_MS = 10 * 60 * 1000;

/** 载荷形状。`v` 留给以后换格式时用，读到不认识的版本一律当作无凭据。 */
type GrantPayload = {
  v: 1;
  at: number;
};

function isGrantPayload(value: unknown): value is GrantPayload {
  if (typeof value !== "object" || value === null) return false;

  const candidate = value as Partial<GrantPayload>;

  return candidate.v === 1 && typeof candidate.at === "number";
}

/**
 * 种下凭据。只在解锁成功该支调用。
 *
 * 值用密钥环原语封装：一份带着时间戳的载荷。封装本身顺带证明了「本进程此刻真的
 * 握有数据钥匙」—— 解不开的时候该函数会抛，而当时本来也不该发凭据。
 */
export async function issueMigrationGrant(): Promise<void> {
  const payload: GrantPayload = { v: 1, at: Date.now() };
  const sealed = await sealValue("data", JSON.stringify(payload));
  const store = await cookies();

  store.set(MIGRATION_COOKIE, sealed, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(MIGRATION_GRANT_TTL_MS / 1000),
    secure: process.env.NODE_ENV === "production",
  });
}

/**
 * 现在有无一枚还没过期的凭据。
 *
 * 任何一步不成立都返回假，绝不抛：其会在页面渲染与动作入口两处被调用，而一个抛错的
 * 权限判断会把「无凭据」变成「全页 500」。锁定时 `openValue` 会抛，此处按假处理。
 */
export async function hasMigrationGrant(): Promise<boolean> {
  const store = await cookies();
  const raw = store.get(MIGRATION_COOKIE)?.value;

  if (!raw) return false;

  return isGrantPayloadFresh(raw);
}

/**
 * 一枚凭据的值还新不新。纯函数一侧，与 cookie 分开，于是探针不必有请求上下文
 * 也能验其；页面与动作则走上面该读 cookie 的版本。
 *
 * 任何一步不成立都返回假，绝不抛：时钟回拨、版本不认识、值被换过、钥匙打不开，
 * 四种都按「无凭据」处理。
 */
export async function isGrantPayloadFresh(raw: string): Promise<boolean> {
  try {
    const parsed: unknown = JSON.parse(await openValue(raw));

    if (!isGrantPayload(parsed)) return false;

    const age = Date.now() - parsed.at;

    // 未来时间戳同样是坏凭据：时钟回拨或伪造，都不放行。
    return age >= 0 && age <= MIGRATION_GRANT_TTL_MS;
  } catch {
    return false;
  }
}

/** 用掉或清除该凭据。 */
export async function clearMigrationGrant(): Promise<void> {
  const store = await cookies();

  store.set(MIGRATION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    secure: process.env.NODE_ENV === "production",
  });
}
