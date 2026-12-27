/**
 * 侧边栏层级判据的探针：`sidebarLevelFor(pathname)` 说得对吗。
 *
 *   npx tsx scripts/probe-sidebar-level.ts
 *
 * 纯逻辑，不连库、不写库 —— 它只读 `lib/nav.ts` 与那两张导航表。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要它
 * ══════════════════════════════════════════════════════════════════════════
 * 这一条判据换成状态之前，它是「从 pathname 前缀派生」的；换成状态之后，它成了
 * **默认值** —— 用户在后台每次打开一页、每次刷新、每次从别处深链进来，看见哪条侧边栏
 * 都由它决定。而它错起来的症状很安静：
 *
 *   1. **斜杠漏了** → `/dashboard/settings-archive` 也被当成设置，侧边栏换掉而地址栏
 *      看着毫无异常。`isLinkActive` 早就为同一个坑加过那个斜杠，这里照抄。
 *   2. **加了第四个层级而没登记** → 那一层永远退回主菜单，且**不报错**。
 *      ③ 那一节把三张导航表与这个函数对起来，就是防它。
 */

import { IDENTITY_NAV } from "@/lib/identity-console";
import { navLeaves, sidebarLevelFor, type SidebarLevel } from "@/lib/nav";
import { GROUPS } from "@/lib/settings/registry";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/** 一条地址应该落在哪一层。写出来比藏在长断言里好读。 */
function expect(pathname: string, wanted: SidebarLevel): void {
  const got = sidebarLevelFor(pathname);
  ok(`${pathname} → ${wanted}`, got === wanted, `实际得到 ${got}`);
}

/* -------------------------------------------------------------------------- */
/* 跑                                                                          */
/* -------------------------------------------------------------------------- */

function main(): void {
  /* ---------------------------------------------------------------- */
  section("① 三段地址各自落对层级");

  expect("/dashboard", "main");
  expect("/dashboard/articles", "main");
  expect("/dashboard/articles/categories", "main");
  expect("/dashboard/moments/abc/edit", "main");
  expect("/dashboard/editor/new", "main");

  expect("/dashboard/settings", "settings");
  expect("/dashboard/settings/general", "settings");
  expect("/dashboard/settings/general/appearance", "settings");

  expect("/dashboard/identity", "identity");
  expect("/dashboard/identity/security", "identity");
  expect("/dashboard/identity/security/keys", "identity");

  /* ---------------------------------------------------------------- */
  section("② 前缀判据不吞掉同开头的别的地址");

  // 这一条是 `isLinkActive` 早就踩过的坑：`/dashboard/settings-archive` 以
  // `/dashboard/settings` 开头，但它是另一条地址。少了那个斜杠，它会点亮设置侧边栏。
  expect("/dashboard/settings-archive", "main");
  expect("/dashboard/settings-archive/general", "main");
  expect("/dashboard/identityX", "main");
  expect("/dashboard/identity-old/keys", "main");

  /* ---------------------------------------------------------------- */
  section("③ 与三张导航表对得上");

  /*
    主菜单里除两个「层级入口」之外的每一条，都必须落在 main —— 也就是说，在后台的
    普通页面上侧边栏不该被换掉。反过来，那两个入口必须落在各自那一层，否则点进去
    侧边栏不换。
  */
  const LEVEL_ROOT: Record<string, SidebarLevel> = {
    "/dashboard/settings": "settings",
    "/dashboard/identity": "identity",
  };

  const wrong: string[] = [];

  for (const leaf of navLeaves()) {
    const wanted = LEVEL_ROOT[leaf.href] ?? "main";
    if (sidebarLevelFor(leaf.href) !== wanted) {
      wrong.push(`${leaf.href}（应为 ${wanted}）`);
    }
  }

  ok(
    `主菜单 ${navLeaves().length} 条都落在该落的层`,
    wrong.length === 0,
    wrong.join("、"),
  );

  ok(
    "两个层级入口确实在 NAV 里（不是只存在于地址栏）",
    Object.keys(LEVEL_ROOT).every((href) =>
      navLeaves().some((leaf) => leaf.href === href),
    ),
  );

  /* 设置：每个分组的概览页都必须在 settings 那一层。 */
  const settingsStrays = GROUPS.map(
    (group) => `/dashboard/settings/${group.id}`,
  ).filter((pathname) => sidebarLevelFor(pathname) !== "settings");

  ok(
    `设置的 ${GROUPS.length} 个分组都在 settings 那一层`,
    settingsStrays.length === 0,
    settingsStrays.join("、"),
  );

  /* 身份中心：四个分组 + 它们挂的每一个模块，都必须在 identity 那一层。 */
  const identityPaths = IDENTITY_NAV.flatMap((group) => [
    group.href,
    ...group.sections.map((section_) => section_.href),
  ]);
  const identityStrays = identityPaths.filter(
    (pathname) => sidebarLevelFor(pathname) !== "identity",
  );

  ok(
    `身份中心的 ${identityPaths.length} 条地址都在 identity 那一层`,
    identityStrays.length === 0,
    identityStrays.join("、"),
  );

  /* 身份中心那一层的每一条都必须以 `/dashboard/identity` 开头 —— 否则它虽然被算进
     了 identity，却会在别的层级上渲染出一份对不上的高亮。 */
  const identityOutside = identityPaths.filter(
    (pathname) => !pathname.startsWith("/dashboard/identity"),
  );
  ok(
    "身份中心的地址真的都在 /dashboard/identity 下",
    identityOutside.length === 0,
    identityOutside.join("、"),
  );

  /* ---------------------------------------------------------------- */

  const total = pass + fail;
  console.log(`\n结果：${total} 条断言 —— ${pass} 通过，${fail} 失败`);

  process.exit(fail === 0 ? 0 : 1);
}

main();
