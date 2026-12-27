/**
 * 侧边栏的**条件显示**：过滤规则对不对。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-nav-visibility.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它测的是规则，不是「库里现在是什么值」
 * ══════════════════════════════════════════════════════════════════════════
 * 用的是**构造出来的树**与**构造出来的值**，所以不连库、不受任何人此刻的配置影响。
 * 这一点是刻意的：这一层现在没有消费者（还没有条目声明条件），如果它只能靠「往库里
 * 写一行、再指望某个键恰好是某个值」来验证，那它就会一直没被验证过。
 *
 * ⚠️ **① 是个例外，而它今天到期了。** `visibleNav()` 在「一个条件都没声明」时原样
 * 返回 `NAV`，一旦有条目声明条件，它就会**真的去查库**。所以这一节现在需要数据库，
 * 而「原样返回同一个对象」那条断言也只在无条件时才成立 —— 见 `main()` 里那段说明。
 *
 * `NODE_OPTIONS=--conditions=react-server` 是为了 `server-only`：被 import 的
 * `lib/services/nav.ts` 带那条标记，少了这个条件它会直接抛。
 */

import "dotenv/config";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { forgetSettings } from "./lib-probe-settings-cache";
import { siteSettings } from "@/lib/db/schema";
import { NAV, type NavNode } from "@/lib/nav";
import { filterNav, visibleNav } from "@/lib/services/nav";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  <- ${detail}` : ""}`);
  }
}

/** 树里所有可达的地址，用来一把比对。 */
function hrefs(tree: readonly NavNode[]): string[] {
  return tree.flatMap((node) =>
    node.kind === "link" ? [node.href] : node.children.map((c) => c.href),
  );
}

/**
 * NAV 里第一个「带 `equals` 条件、并且有地址」的条目。
 *
 * `in` 那种条件**刻意不收**：它要构造一个「不在集合里」的值，而那取决于集合里有什么，
 * 写起来容易变成「挑一个恰好不在里面的数」—— 那种断言会随集合内容悄悄失效。
 */
function firstConditionalEntry(
  nodes: readonly NavNode[],
): { href: string; key: string; equals: unknown } | null {
  for (const node of nodes) {
    const children = node.kind === "link" ? [node] : node.children;

    for (const child of children) {
      const when = child.visibleWhen;
      if (!when || !("equals" in when)) continue;

      return { href: child.href, key: when.key, equals: when.equals };
    }
  }

  return null;
}

/**
 * 条件「不成立」那一侧该写什么值。
 *
 * 布尔取反是最常见的那一种（`app.enabledSettingKey` 生成的就是 `{ equals: true }`）。
 * 字符串接一个后缀。认不出来的类型返回 `null` —— 调用方跳过并**打印原因**，
 * 而不是随便挑一个值赌它不相等。
 */
function nonMatchingValue(equals: unknown): unknown | null {
  if (equals === true) return false;
  if (equals === false) return true;
  if (typeof equals === "string") return `${equals}-probe-other`;

  return null;
}

/**
 * ══════════════════════════════════════════════════════════════════════════
 *  接线验证：过滤**真的被用上了吗**
 * ══════════════════════════════════════════════════════════════════════════
 * 上面那两条子集断言只能挡住「返回了 NAV 里没有的东西」。它们的缺口很具体：
 * **一个「原样返回 NAV」的空壳实现全都通过** —— 子集成立、长度相等、什么都没多。
 * 而「有条目声明条件之后，这一层开始真的过滤」正是这一节存在的全部理由。
 *
 * 所以这里把某个条件依赖的设置**临时翻到两侧**，看那一条真的跟着出现 / 消失：
 *
 *   写成条件成立的值 → 它必须在树里
 *   写成不成立的值   → 它必须不在树里
 *
 * 那是**唯一**能证明「读到的值真的参与了判定」的办法 —— 规则本身由下面第二节
 * 用构造出来的树覆盖，这里要验的是「值从哪儿来」那一段。
 *
 * ⚠️ 它会临时改一行**站点真实的设置**，所以：跑之前把整行原样记下来，
 * `finally` 里还原（原来没有行就删掉），跑完再断言「那一条回到了原来的可见状态」。
 * 共用开发库里不这么做，等于拿别人的配置当试验品。
 */
async function wiringCase(
  wasVisible: boolean,
): Promise<void> {
  const target = firstConditionalEntry(NAV);

  if (!target) {
    console.log("  · NAV 里的条件没有 `equals` 那种写法，接线验证跳过");
    return;
  }

  const nonMatching = nonMatchingValue(target.equals);
  if (nonMatching === null) {
    console.log(
      `  · 条件的取值是 ${typeof target.equals}，构造不出安全的「不成立」值，接线验证跳过`,
    );
    return;
  }

  const [original] = await db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.key, target.key))
    .limit(1);

  const write = async (value: unknown): Promise<void> => {
    await db
      .insert(siteSettings)
      .values({
        key: target.key,
        value: value as never,
        domain: original?.domain ?? "",
        exposure: (original?.exposure ?? "public") as never,
        valueType: original?.valueType ?? "text",
        owner: original?.owner ?? "custom",
        category: original?.category ?? "general",
      })
      .onConflictDoUpdate({
        target: siteSettings.key,
        set: { value: value as never },
      });
      forgetSettings();
  };

  try {
    await write(target.equals);
    ok(
      `条件成立时，${target.href} 在树里`,
      hrefs(await visibleNav()).includes(target.href),
    );

    await write(nonMatching);
    ok(
      `条件不成立时，${target.href} 不在树里`,
      !hrefs(await visibleNav()).includes(target.href),
    );
  } finally {
    if (original) {
      await db
        .update(siteSettings)
        .set({ value: original.value as never })
        .where(eq(siteSettings.key, target.key));
        forgetSettings();
    } else {
      await db.delete(siteSettings).where(eq(siteSettings.key, target.key));
      forgetSettings();
    }
  }

  ok(
    `还原之后，${target.href} 回到跑之前那个可见状态`,
    hrefs(await visibleNav()).includes(target.href) === wasVisible,
  );
}

async function main(): Promise<void> {
  /* ---------------------------------------------------------------- */
  console.log("\n── ① 没有条件时这一层什么都不做");

  /*
    先数条件，再决定这一节断言什么。

    ⚠️ **「原样返回 `NAV` 本身」只在无条件时成立。** 第一版把它写成了无条件断言，
    靠的是「还没有消费者」这个当时为真的前提；第一个 App 把 `enabledSettingKey`
    挂上来之后，`visibleNav()` 走的是查库过滤那条路，返回的是**一份副本** ——
    那时这条断言会红，而红的理由不是代码坏了。

    所以这里按条件分支：无条件时照旧断言「同一个对象」（那是这条捷径的全部意义，
    不能因为暂时没人用就删掉），有条件时改为断言**结果是 NAV 的子集且不比 NAV 多**。
  */
  const declared = (JSON.stringify(NAV).match(/visibleWhen/g) ?? []).length;

  const tree = await visibleNav();

  if (declared === 0) {
    ok("原样返回 `NAV` 本身，不是一份恰好相等的副本", tree === NAV);
  } else {
    console.log(`  当前 NAV 里有 ${declared} 处条件声明（这一层已有消费者）`);

    const every = new Set(hrefs(NAV));
    ok(
      "过滤后的树没有多出 NAV 里没有的地址",
      hrefs(tree).every((href) => every.has(href)),
    );
    ok("过滤后的树不深于 NAV", hrefs(tree).length <= hrefs(NAV).length);

    /*
      ⚠️ 上面两条**不足以**证明过滤生效 —— 一个原样返回 `NAV` 的空壳实现两条都过。
      所以下面这条接线验证是这一节真正的主角，理由写在它自己头上。
    */
    await wiringCase(hrefs(tree).includes(firstConditionalEntry(NAV)?.href ?? ""));
  }

  /* ---------------------------------------------------------------- */
  console.log("\n── ② 过滤规则");

  const sample: NavNode[] = [
    {
      kind: "link",
      href: "/always",
      label: "没有条件",
      icon: "system",
      match: "exact",
    },
    {
      kind: "link",
      href: "/on",
      label: "开关为真时可见",
      icon: "system",
      match: "exact",
      visibleWhen: { key: "apps.music.enabled", equals: true },
    },
    {
      kind: "link",
      href: "/any",
      label: "两个取值任一即可见",
      icon: "system",
      match: "exact",
      visibleWhen: {
        key: "apps.monument.effect",
        in: ["desaturate", "mono"],
      },
    },
    {
      kind: "group",
      id: "g",
      label: "一个分组",
      icon: "system",
      children: [
        {
          kind: "link",
          href: "/g/a",
          label: "子项",
          icon: "system",
          match: "exact",
          visibleWhen: { key: "apps.music.enabled", equals: true },
        },
      ],
    },
  ];

  const nothing = hrefs(filterNav(sample, {}));
  ok("没有条件的条目留下", nothing.includes("/always"));
  ok("条件不成立就丢掉", !nothing.includes("/on"));
  ok("读不到值一律按不成立处理", !nothing.includes("/any"));
  ok("子项被滤空的分组整个消失", !nothing.some((h) => h.startsWith("/g/")));

  const everything = hrefs(
    filterNav(sample, {
      "apps.music.enabled": true,
      "apps.monument.effect": "mono",
    }),
  );
  ok("条件成立就留下", everything.includes("/on"));
  ok("集合判断命中任一取值即成立", everything.includes("/any"));
  ok("分组带着子项回来", everything.includes("/g/a"));

  const other = hrefs(
    filterNav(sample, { "apps.monument.effect": "none" }),
  );
  ok("集合判断没命中时不成立", !other.includes("/any"));

  /* ---------------------------------------------------------------- */
  const total = pass + fail;
  console.log(`\n结果：${total} 条断言 —— ${pass} 通过，${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

void main();
