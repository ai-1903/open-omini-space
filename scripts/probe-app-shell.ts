/**
 * App 外壳的探针。
 *
 *   npx tsx scripts/probe-app-shell.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是什么
 * ══════════════════════════════════════════════════════════════════════════
 * 这套框架的全部价值在于**加一个 App 只改一处**。而「只改一处」有一个反向的代价：
 * 注册表与它派生出来的东西对不上时，**不会有任何报错**。
 *
 * 具体有三种静默失效，这个探针逐个钉住：
 *
 * 1. **锚点找不到，于是入口不插入。** `withAppEntries` 明确选择「宁可不出现也不
 *    挪到末尾」—— 那是有意的，但它意味着改一次主菜单的地址就可能悄悄摘掉一个 App
 *    的入口。所以这里断言「每一个注册了的 App 都在主侧边栏里有一行」。
 * 2. **地址空间重叠。** 两个 App 的 `basePath` 互相包含时，`appForPathname` 返回
 *    先注册的那一个，而表现是「进 B 却看到 A 的侧边栏」。所以这里断言两两不重叠。
 * 3. **层级值读不回来。** `app:linker` 这个前缀读写分处两地，改一处漏一处会让
 *    侧边栏查不到 App 而落回主菜单 —— 页面还在，只是左侧那一列是错的。
 *
 * 另外它顺带钉住「设置与身份中心优先于 App」这条顺序：将来某个 App 万一选了一个
 * 更靠前的 basePath，先命中的仍是那两处硬编码的。
 *
 * 不连库、不起服务器：这套框架是**纯数据 + 纯函数**，所以这个探针也不需要它们。
 */

import {
  appActiveHref,
  appForPathname,
  APPS,
  appShell,
} from "../src/lib/app-shell";
import {
  NAV,
  navLeaves,
  sidebarLevelFor,
} from "../src/lib/nav";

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

/* -------------------------------------------------------------------------- */

section("地址空间");

ok("至少注册了一个 App", APPS.length > 0, `APPS.length = ${APPS.length}`);

for (const app of APPS) {
  ok(
    `${app.id}：根地址回到自己`,
    appForPathname(app.basePath)?.id === app.id,
    `appForPathname(${app.basePath}) = ${appForPathname(app.basePath)?.id}`,
  );

  const child = `${app.basePath}/links`;
  ok(
    `${app.id}：子地址回到自己`,
    appForPathname(child)?.id === app.id,
    `appForPathname(${child}) = ${appForPathname(child)?.id}`,
  );
}

/*
  ⚠️ 没有那个斜杠的话 `/dashboard/linkerfoo` 会落进 `/dashboard/linker`。
  这条断言就是为它写的 —— 一个前缀判定少了斜杠，症状是「一个不存在的地址显示
  某个 App 的侧边栏」，而那看起来像是页面自己坏了。
*/
ok(
  "前缀不误伤：/dashboard/linkerfoo 不属于任何 App",
  appForPathname("/dashboard/linkerfoo") === null,
  `得到 ${appForPathname("/dashboard/linkerfoo")?.id}`,
);

for (let i = 0; i < APPS.length; i += 1) {
  for (let j = i + 1; j < APPS.length; j += 1) {
    const a = APPS[i];
    const b = APPS[j];
    const overlaps =
      a.basePath === b.basePath ||
      a.basePath.startsWith(`${b.basePath}/`) ||
      b.basePath.startsWith(`${a.basePath}/`);

    ok(`${a.id} 与 ${b.id} 的地址空间不重叠`, !overlaps);
  }
}

section("主侧边栏的入口由注册表派生");

const leaves = navLeaves(NAV);
const hrefs = leaves.map((leaf) => leaf.href);

/** 顶层节点（分组不进 `hrefs`），用来判「某一行是不是一级入口」。 */
const topLevel = NAV.filter((node) => node.kind === "link").map((node) => node.href);

/** 某个分组当前的全部子项。找不到分组时给空数组。 */
function groupChildren(id: string): readonly { href: string; visibleWhen?: unknown }[] {
  const group = NAV.find((node) => node.kind === "group" && node.id === id);

  return group && group.kind === "group" ? group.children : [];
}

/*
    一、DEAR AI 的入口与「App」区域

    规格 §7.1 与 §13（决策 D2）：AI 是「照片」之后的第一个一级入口；五个内建 App 收进
    一个「App」父菜单。两条都不是渲染层的判断：渲染只认树，树错了界面就错了，而树错了
    不会有任何报错。

    因此此处钉住四件事：
      1. AI 紧跟「照片」，且在一级；
      2. 「App」区域存在、标签与图标对；
      3. 组内次序恰为注册表声明的五项，且五项不再是一级入口；
      4. 仍在一级的 Linker 与音乐舱未落进组内（其锚点顺延，不是搬家）。
*/
{
  const galleryIndex = hrefs.indexOf("/dashboard/gallery");
  const aiIndex = hrefs.indexOf("/dashboard/ai");

  ok("AI 入口在导航里", aiIndex !== -1);
  ok(
    "AI 紧跟「照片」",
    galleryIndex !== -1 && aiIndex === galleryIndex + 1,
    `照片在 ${galleryIndex}，AI 在 ${aiIndex}`,
  );
  ok("AI 是一级入口", topLevel.includes("/dashboard/ai"));

  const apps = groupChildren("apps");
  const group = NAV.find((node) => node.kind === "group" && node.id === "apps");

  ok("「App」区域存在", group !== undefined);
  ok(
    "「App」区域的标签是 App",
    group !== undefined && group.kind === "group" && group.label === "App",
    group !== undefined && group.kind === "group" ? group.label : "—",
  );
  ok(
    "「App」区域的图标复用设置页的图标",
    group !== undefined && group.kind === "group" && group.icon === "boxes",
    group !== undefined && group.kind === "group" ? group.icon : "—",
  );

  const expectedGroupOrder = [
    "/dashboard/live-text",
    "/dashboard/monument",
    "/dashboard/travel",
    "/dashboard/romance",
    "/dashboard/cloud",
  ].join(" -> ");

  ok(
    "组内次序恰为五项",
    apps.map((child) => child.href).join(" -> ") === expectedGroupOrder,
    apps.map((child) => child.href).join(" -> "),
  );

  for (const href of expectedGroupOrder.split(" -> ")) {
    ok(`${href} 不再是一级入口`, !topLevel.includes(href));
  }

  ok(
    "Linker 顺延到 AI 之后",
    hrefs.indexOf("/dashboard/linker") === aiIndex + 1 || aiIndex === -1,
    `AI 在 ${aiIndex}，Linker 在 ${hrefs.indexOf("/dashboard/linker")}`,
  );

  ok(
    "音乐舱紧跟 Linker",
    hrefs.indexOf("/dashboard/music") === hrefs.indexOf("/dashboard/linker") + 1,
    `Linker 在 ${hrefs.indexOf("/dashboard/linker")}，音乐舱在 ${hrefs.indexOf("/dashboard/music")}`,
  );

  ok(
    "Linker 与音乐舱仍是一级入口（锚点顺延，不是搬进组里）",
    topLevel.includes("/dashboard/linker") && topLevel.includes("/dashboard/music"),
  );

  const appsIndex = NAV.findIndex((node) => node.kind === "group" && node.id === "apps");
  const identityIndex = NAV.findIndex(
    (node) => node.kind === "link" && node.href === "/dashboard/identity",
  );

  ok(
    "「App」区域在音乐舱之后、身份中心之前",
    appsIndex > 0 && identityIndex > appsIndex,
    `App 组在 ${appsIndex}，身份中心在 ${identityIndex}`,
  );
}

for (const app of APPS) {
  /*
    这一条是本节的重点：`withAppEntries` 找不到锚点时会**安静地不插入**。
    不插入是有意的设计（见 AppShell.mainEntry.after），但没有断言的话，
    「主菜单被重构过一次」与「这个 App 从来没注册过」在界面上长得一样。
  */
  const index = hrefs.indexOf(app.basePath);
  const anchorLabel = app.mainEntry.afterGroup
    ? `分组 ${app.mainEntry.afterGroup}`
    : app.mainEntry.after;

  ok(
    `${app.id}：主侧边栏里有入口（锚点 ${anchorLabel} 找得到）`,
    index !== -1,
  );

  if (index === -1) continue;

  /*
    两种锚点分别断言：
    - after：入口紧跟在锚点 leaf 之后（原有语义，不变）。
    - afterGroup：入口紧跟在该顶层分组的最后一个 leaf 之后；用分组 id 定位，
      避免与「分组内同名 href」混淆。
  */
  /*
    落在父菜单里的 App 不含 `after`：位置由组内次序决定（`APPS` 的顺序），因此
    两条判据分开写。混在一起的话，一个「已搬进组里、但锚点还留着」的 App 会同时被两边
    判过一次，而其中一边必然出错。
  */
  if (app.mainEntry.parentGroup) {
    const siblings = groupChildren(app.mainEntry.parentGroup).map((child) => child.href);

    ok(
      `${app.id}：在 ${app.mainEntry.parentGroup} 组内`,
      siblings.includes(app.basePath),
      siblings.join(" -> "),
    );
    /*
      此处不 continue：组内成员与一级成员共用后面几条判据（前缀匹配、显隐条件由
      `enabledSettingKey` 派生、设置页在自身的地址空间里）。搬进父菜单只是换了落点，
      三件事一条都没变，提前退出会让前述判据对五个 App 静默失效。
    */
  } else if (app.mainEntry.afterGroup) {
    const group = NAV.find(
      (node) => node.kind === "group" && node.id === app.mainEntry.afterGroup,
    );
    const lastChildHref =
      group && group.kind === "group"
        ? group.children[group.children.length - 1]?.href
        : undefined;
    const groupLastIndex = lastChildHref ? hrefs.indexOf(lastChildHref) : -1;

    ok(
      `${app.id}：入口紧跟在 ${app.mainEntry.afterGroup} 分组之后`,
      groupLastIndex !== -1 && index === groupLastIndex + 1,
      `分组末项在 ${groupLastIndex}，入口在 ${index}`,
    );
  } else {
    const anchorIndex = hrefs.indexOf(app.mainEntry.after ?? "");

    ok(
      `${app.id}：入口紧跟在 ${app.mainEntry.after} 之后`,
      anchorIndex !== -1 && index === anchorIndex + 1,
      `锚点在 ${anchorIndex}，入口在 ${index}`,
    );
  }

  const entry = leaves[index];

  ok(
    `${app.id}：入口按前缀匹配`,
    entry.match === "prefix",
    `match = ${entry.match}`,
  );

  /*
    ⚠️ **可选 App 的显隐条件必须由 `enabledSettingKey` 派生出来，而不是各写一遍。**

    六个 App 各写一次 `{ key: "apps.x.enabled", equals: true }` 的话，
    写错一个键名的表现是「开关打开了、侧边栏还是不出现」—— 两边看起来都正常。
    这一条钉的是「派生确实发生了」。
  */
  if (app.enabledSettingKey) {
    ok(
      `${app.id}：入口的显隐条件由 enabledSettingKey 派生`,
      entry.visibleWhen?.key === app.enabledSettingKey &&
        "equals" in entry.visibleWhen &&
        entry.visibleWhen.equals === true,
      JSON.stringify(entry.visibleWhen),
    );
  }

  /*
    ⚠️ **App 自己的设置页必须落在它自己的地址空间里。**

    跳出去的话，「进到这一片之后侧边栏换成它自己的」这条规则会中断 ——
    站主在 App 里点设置，侧边栏变回主菜单，看起来像走错了地方。
  */
  if (app.settings) {
    ok(
      `${app.id}：设置页在自己的地址空间里`,
      app.settings.href === app.basePath ||
        app.settings.href.startsWith(`${app.basePath}/`),
      app.settings.href,
    );

    ok(
      `${app.id}：设置页在内部导航里有一条`,
      app.nav.some((link) => link.href === app.settings?.href),
      app.settings.href,
    );
  }
}

section("App 的启用开关");

/*
  0.40 起 Linker 也可由站主开关，因此「系统应用」不再有成员；不带
  `enabledSettingKey` 的只剩产物归属型 App（FeedBack，只在内测产物里注册）。
  本节改为按开关键对账：带键的 App 必须与注册表登记的键一致，不带键的只能是
  产物归属型。
*/
ok(
  "至少有一个 App 带启用开关",
  APPS.some((app) => app.enabledSettingKey !== undefined),
  APPS.filter((app) => !app.enabledSettingKey).map((app) => app.id).join(", "),
);

ok(
  "带启用开关的键名均落在 apps.*.enabled",
  APPS.filter((app) => app.enabledSettingKey !== undefined).every(
    (app) =>
      app.enabledSettingKey !== undefined &&
      app.enabledSettingKey.startsWith("apps.") &&
      app.enabledSettingKey.endsWith(".enabled"),
  ),
);

{
  const liveText = APPS.find((app) => app.id === "liveText");

  ok("Live Text 注册进来了", liveText !== undefined);
  ok(
    "Live Text 的启用开关",
    liveText?.enabledSettingKey === "apps.liveText.enabled",
    liveText?.enabledSettingKey,
  );
}

{
  const linker = APPS.find((app) => app.id === "linker");

  ok("Linker 注册进来了", linker !== undefined);
  ok(
    "Linker 的启用开关",
    linker?.enabledSettingKey === "apps.linker.enabled",
    linker?.enabledSettingKey,
  );
}

ok(
  "不带启用开关的只有产物归属型 App",
  APPS.filter((app) => app.enabledSettingKey === undefined).every(
    (app) => app.id === "feedback",
  ),
  APPS.filter((app) => app.enabledSettingKey === undefined)
    .map((app) => app.id)
    .join(", "),
);

section("App 与侧边栏的关系");

/*
  ══════════════════════════════════════════════════════════════════════════
  ⚠️ App **不再是侧边栏的一层**
  ══════════════════════════════════════════════════════════════════════════
  它一度与设置系统、身份中心一样整条替换侧边栏。现在不是：App 的导航渲染在它
  自己的主空间里（见 `components/dashboard/app-frame.tsx`）。

  所以这一节钉住两件事：

    1. **进到某一片 App 地址空间时，侧边栏仍然是主菜单** —— 这是这一轮改动的
       判据。它退回去的方式很简单（有人再把 App 加回 `sidebarLevelFor`），
       而那种错误的症状是「站主从 Linker 跳到文章列表要先点返回」。
    2. 「当前在哪一个 App 里」改由 `appForPathname()` 回答 —— 它是主空间套不套
       `AppFrame` 的唯一判据，所以它判错等于导航整条挂错地方。

  📌 与 `sidebarLevelFor` 的「带斜杠」判据一起测：`/dashboard/linkerfoo` 与
  `/dashboard/linker` 是两片不同的地址空间，两边都必须分得清。
*/

for (const app of APPS) {
  ok(
    `在 ${app.basePath} 里时侧边栏仍是主菜单`,
    sidebarLevelFor(app.basePath) === "main",
    `得到 ${sidebarLevelFor(app.basePath)}`,
  );

  const child = `${app.basePath}/links`;

  ok(
    `在 ${child} 里时侧边栏仍是主菜单`,
    sidebarLevelFor(child) === "main",
    `得到 ${sidebarLevelFor(child)}`,
  );

  ok(
    `${child} 归属 ${app.id}`,
    appForPathname(child)?.id === app.id,
    `得到 ${appForPathname(child)?.id ?? "null"}`,
  );
}

ok("不在任何 App 里时给 null", appForPathname("/dashboard") === null);
ok(
  "前缀判定带斜杠（/dashboard/linkerfoo 不属于 Linker）",
  appForPathname("/dashboard/linkerfoo") === null,
);

section("sidebarLevelFor");

ok("/dashboard → main", sidebarLevelFor("/dashboard") === "main");
ok("/dashboard/editor/new → main", sidebarLevelFor("/dashboard/editor/new") === "main");

ok(
  "/dashboard/settings → settings",
  sidebarLevelFor("/dashboard/settings") === "settings",
);
ok(
  "/dashboard/settings/appearance → settings",
  sidebarLevelFor("/dashboard/settings/appearance") === "settings",
);
ok(
  "/dashboard/identity/security → identity",
  sidebarLevelFor("/dashboard/identity/security") === "identity",
);

ok(
  "设置侧边栏不会被同名后缀抢走（/dashboard/settings-archive）",
  sidebarLevelFor("/dashboard/settings-archive") === "main",
  `得到 ${sidebarLevelFor("/dashboard/settings-archive")}`,
);

section("内部导航的判定");

const linker = appShell("linker");

ok("linker 的外壳查得到", linker !== undefined);

if (linker) {
  ok(
    "落地页在 basePath 上",
    linker.home.href === linker.basePath,
    `home = ${linker.home.href}`,
  );

  for (const link of linker.nav) {
    ok(
      `${link.href} 在这一片地址空间里`,
      link.href === linker.basePath || link.href.startsWith(`${linker.basePath}/`),
    );
  }

  /*
    ⚠️ 落地页必须在 `nav` 里有一条同地址的项，否则 `app-nav.tsx` 会渲染出两条
    「概览」（它按地址去重，去不掉不存在的重复）。
  */
  ok(
    "落地页在 nav 里有一条同地址的项",
    linker.nav.some((link) => link.href === linker.home.href),
  );

  ok(
    "停在概览时点亮的是概览",
    appActiveHref(linker, "/dashboard/linker") === "/dashboard/linker",
    `得到 ${appActiveHref(linker, "/dashboard/linker")}`,
  );

  ok(
    "停在子页时点亮的是子页",
    appActiveHref(linker, "/dashboard/linker/links/abc") ===
      "/dashboard/linker/links",
    `得到 ${appActiveHref(linker, "/dashboard/linker/links/abc")}`,
  );

  /*
    `exact` 的项不该在子路径上亮。分类页是一个确定的目的地，
    没有子页面；真出现 `/dashboard/linker/categories/xxx` 时那是一个没人
    声明过的地址，不该被算作「你在分类页上」。
  */
  ok(
    "exact 的项不在子路径上亮",
    appActiveHref(linker, "/dashboard/linker/categories/xxx") === null,
    `得到 ${appActiveHref(linker, "/dashboard/linker/categories/xxx")}`,
  );
}

/* -------------------------------------------------------------------------- */

console.log(`\n${pass} 条通过，${fail} 条失败。`);
process.exit(fail === 0 ? 0 : 1);
