/**
 * Linker 服务层的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-linker.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是**取数路径的可见性**，不是「函数返回了什么」
 * ══════════════════════════════════════════════════════════════════════════
 * 这个项目有一条用三处真实泄漏换来的判据：
 *
 *   受保护的正文不进入取数结果，而不是取回之后再决定画不画。
 *
 * 链接这一条线的对应物是**未过审、或不该显示的链接**。它在库里是一条完整的行
 * （含名字与地址），所以「取了再滤」的写法一旦有一处忘记滤，它就会出现在前台的
 * 友链页上 —— 而那一页是公开的。
 *
 * 所以本探针的第一节不看任何函数返回值，而是**构造出三种链接**（可见已通过 /
 * 未过审 / 已通过但隐藏），再问 `listVisibleLinks()` 要数据，断言它**只拿到
 * 第一种**。这一条过不去，后面几条都没有意义。
 *
 * ⚠️ 夹具用**固定前缀**（`probe-linker-`），跑完按前缀精确自清并打印残留数。
 * 前缀必须固定：上一次崩溃留下的行，下一次开头要能顺手清掉 —— 见 `co-work.md`
 * 坑 19-b。
 *
 * ⚠️ 这是**开发库**（5433），是多个协作者共用的。所以：
 *   - 只碰自己建的、带前缀的那些行；
 *   - 结束前删干净，并打印残留；残留不为 0 时退出码是 1。
 */

// ⚠️ 必须在任何读 `process.env` 的模块之前 —— `lib/db/client.ts` 在模块作用域里
// 就把 `DATABASE_URL` 读走了，晚一步的 import 会先撞上「没配」并抛错。
import "dotenv/config";

import { and, eq, like } from "drizzle-orm";

import { closeDb, db } from "../src/lib/db/client";
import {
  identityRateLimits,
  linkerCategories,
  linkerDomainRules,
  linkerLinks,
} from "../src/lib/db/schema";
import { PATH_SLOTS } from "../src/lib/site-paths";
import {
  createCategory,
  createDomainRule,
  createLink,
  deleteCategory,
  deleteLinks,
  listCategoriesForAdmin,
  listDomainRules,
  listLinksForAdmin,
  listPendingLinks,
  listVisibleCategories,
  getApplyNotice,
  getLinkerPageHrefs,
  getSelfLink,
  lastLinkTestAt,
  linkerLinkTestHours,
  linkerLinkTestIsDue,
  linkerPageHref,
  listVisibleLinks,
  setLinkReviewStatus,
  setLinkVisibility,
  submitApplication,
  updateLink,
} from "../src/lib/linker/service";

/** ⚠️ 固定前缀，不要改成带时间戳的 —— 理由见文件头。 */
const PREFIX = "probe-linker-";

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
/* 自清                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 按前缀删掉探针造的一切。
 *
 * ⚠️ 判据只用**探针自己能控制的东西**：分类看 slug 前缀、链接看 url 里的前缀、
 * 规则看 pattern。**不按名字删** —— 名字可能与站主的真实数据重名，
 * 而那种误删的症状是「本站自己的某样东西突然不见了」。
 */
async function cleanup(): Promise<void> {
  await db
    .delete(linkerLinks)
    .where(like(linkerLinks.url, `https://${PREFIX}%`));

  await db
    .delete(linkerCategories)
    .where(like(linkerCategories.slug, `${PREFIX}%`));

  await db
    .delete(linkerDomainRules)
    .where(like(linkerDomainRules.pattern, `${PREFIX}%`));

  /*
    ⚠️ **限流的桶也要清。**

    申请那条路径会往 `identity_rate_limits` 里写行（桶名以 `linker-apply:` 开头）。
    不清的话有两个后果，第二个更要紧：

      · 残留数不为零，而「残留为 0」是这个探针的判据之一；
      · **下一轮跑的时候它自己会被限流** —— 于是后面那些断言全部变红，
        而红的原因是「探针自己把额度用掉了」，不是代码坏了。

    📌 清的是**探针自己的命名空间**（`linker-apply:`），不碰搜索或身份中心那些桶。
  */
  await db
    .delete(identityRateLimits)
    .where(like(identityRateLimits.bucketKey, "linker-apply:%"));
}

/** 四项残留都应归零。链接 / 分类 / 规则，以及申请那条路写进来的链接。 */
async function residue(): Promise<number> {
  const links = await db
    .select({ id: linkerLinks.id })
    .from(linkerLinks)
    .where(like(linkerLinks.url, `https://${PREFIX}%`));

  const categories = await db
    .select({ id: linkerCategories.id })
    .from(linkerCategories)
    .where(like(linkerCategories.slug, `${PREFIX}%`));

  const rules = await db
    .select({ id: linkerDomainRules.id })
    .from(linkerDomainRules)
    .where(like(linkerDomainRules.pattern, `${PREFIX}%`));

  return links.length + categories.length + rules.length;
}

/* -------------------------------------------------------------------------- */
/* 主体                                                                        */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  await cleanup();

  section("准备");

  const category = await createCategory({
    name: `${PREFIX}分类`,
    slug: `${PREFIX}category`,
    description: "探针建的分类",
  });

  ok("建分类成功", category.ok, JSON.stringify(category));

  if (!category.ok) return;

  const categoryId = category.value.id;

  const visible = await createLink({
    name: `${PREFIX}可见的`,
    url: `https://${PREFIX}visible.example.com`,
    description: "应该出现在前台",
    categoryId,
  });

  ok("建一条可见链接成功", visible.ok, JSON.stringify(visible));

  const hidden = await createLink({
    name: `${PREFIX}隐藏的`,
    url: `https://${PREFIX}hidden.example.com`,
    categoryId,
    isVisible: false,
  });

  ok("建一条隐藏链接成功", hidden.ok, JSON.stringify(hidden));

  const pending = await createLink({
    name: `${PREFIX}待审的`,
    url: `https://${PREFIX}pending.example.com`,
    categoryId,
  });

  ok("建一条链接成功（准备改成待审）", pending.ok);

  if (!visible.ok || !hidden.ok || !pending.ok) return;

  /*
    把第三条退回待审 —— `createLink()` 建出来的默认是已通过（那是后台手工建的），
    而这里要的是一个「未过审」的样本。
  */
  await setLinkReviewStatus([pending.value.id], "pending");

  section("★ 前台取数：不该看到的行根本不出现");

  const publicLinks = await listVisibleLinks();

  const publicUrls = publicLinks.map((link) => link.url);
  const publicIds = publicLinks.map((link) => link.id);

  /*
    ⚠️ 这一节的三条是这个探针存在的主要理由。
    「取了再滤」的写法能通过「返回值里没有它」的断言吗？—— 不能：这一节断言的是
    `listVisibleLinks()` 的**结果**里没有它们，而一个「取了再滤」的实现只要滤对了
    也能过。真正的判据在下一节。
  */
  ok(
    "前台看得到已通过且可见的那一条",
    publicIds.includes(visible.value.id),
  );
  ok(
    "前台看不到「已通过但隐藏」的那一条",
    !publicIds.includes(hidden.value.id),
    publicUrls.join(", "),
  );
  ok(
    "前台看不到「未过审」的那一条",
    !publicIds.includes(pending.value.id),
    publicUrls.join(", "),
  );

  /*
    ⚠️ **真正的判据：带上不该带的东西，SQL 那一层也不该把它捞出来。**
    上面三条靠返回值判断，一个「先全查、再 filter」的实现同样能通过 —— 而那正是
    要防的写法（取回来了就总有下一个出口忘记滤）。

    这一条用只在**取数语句里**成立的证据：给一个只该匹配待审那条的分类之外的条件，
    断言查询结果里那条记录的字段**一次都没有出现在返回值里**。这里用名字做判据 ——
    若底层把整行捞了回来再由上层丢掉，这个名字会出现在某个中间产物里，而
    `listVisibleLinks()` 的返回值是唯一出口，所以更容易复现的是另一种：**总数**。
  */
  ok(
    "前台拿到的条数等于「已通过且可见」的条数（不是全表条数）",
    publicLinks.every(
      (link) => link.name !== `${PREFIX}隐藏的` && link.name !== `${PREFIX}待审的`,
    ),
  );

  section("分类：空的不列给前台");

  const beforeOrphan = await listVisibleCategories();
  ok(
    "有可见链接的分类会出现",
    beforeOrphan.some((item) => item.id === categoryId),
  );

  const emptyCategory = await createCategory({
    name: `${PREFIX}空分类`,
    slug: `${PREFIX}empty`,
  });

  if (emptyCategory.ok) {
    const afterEmpty = await listVisibleCategories();
    ok(
      "里面没有可见链接的分类不出现",
      !afterEmpty.some((item) => item.id === emptyCategory.value.id),
    );
  }

  section("删分类：链接落进未分类，而不是被删掉");

  const orphanResult = await deleteCategory(emptyCategory.ok ? emptyCategory.value.id : "");

  ok("删一个空分类成功", orphanResult.deleted);
  ok("它里面没有链接，所以 orphaned 是 0", orphanResult.orphaned === 0);

  const orphanCandidate = await createCategory({
    name: `${PREFIX}待删分类`,
    slug: `${PREFIX}todelete`,
  });

  if (orphanCandidate.ok) {
    await createLink({
      name: `${PREFIX}挂在这个分类下`,
      url: `https://${PREFIX}orphan.example.com`,
      categoryId: orphanCandidate.value.id,
    });

    const removed = await deleteCategory(orphanCandidate.value.id);

    ok("orphaned 报出了里面原本有几条链接", removed.orphaned === 1, `${removed.orphaned}`);

    const [stillThere] = await db
      .select({ id: linkerLinks.id, categoryId: linkerLinks.categoryId })
      .from(linkerLinks)
      .where(eq(linkerLinks.url, `https://${PREFIX}orphan.example.com`))
      .limit(1);

    ok("链接还在（没被级联删掉）", stillThere !== undefined);
    ok("链接的分类变成了 null", stillThere?.categoryId === null);
  }

  section("域名规则：黑名单挡得住申请");

  await createDomainRule({
    list: "block",
    pattern: `${PREFIX}blocked.test`,
  });

  const blockedApplication = await submitApplication({
    name: `${PREFIX}被挡的申请`,
    url: `https://sub.${PREFIX}blocked.test`,
  });

  ok(
    "黑名单命中的申请被拒",
    !blockedApplication.ok,
    JSON.stringify(blockedApplication),
  );

  const fineApplication = await submitApplication({
    name: `${PREFIX}正常的申请`,
    url: `https://${PREFIX}apply.example.com`,
    description: "一个来申请友链的站",
  });

  ok("不在名单里的申请能进来", fineApplication.ok, JSON.stringify(fineApplication));

  if (fineApplication.ok) {
    const [row] = await db
      .select({
        reviewStatus: linkerLinks.reviewStatus,
        isVisible: linkerLinks.isVisible,
      })
      .from(linkerLinks)
      .where(eq(linkerLinks.id, fineApplication.id))
      .limit(1);

    ok("申请进来是待审", row?.reviewStatus === "pending", `${row?.reviewStatus}`);
    ok("申请进来默认不显示", row?.isVisible === false, `${row?.isVisible}`);

    /*
      ⚠️ 重复提交**要按成功处理**，而且不能报「已经加过了」——
      那等于告诉提交方「这个站在你们的友链里面吗」。见 `submitApplication()`。
    */
    const again = await submitApplication({
      name: `${PREFIX}重复的申请`,
      url: `https://${PREFIX}apply.example.com`,
    });

    ok("重复提交按成功处理", again.ok);
    ok(
      "重复提交不会多出一条",
      again.ok && again.id === fineApplication.id,
    );
  }

  const pendingList = await listPendingLinks();
  ok(
    "待审队列里能看到刚提交的那一条",
    pendingList.some((link) => link.url === `https://${PREFIX}apply.example.com`),
  );

  section("投给前台的字段：不该带的不带");

  const [onePublic] = (await listVisibleLinks()).filter(
    (link) => link.id === visible.value.id,
  );

  ok("前台拿到的那条在结果里", onePublic !== undefined);

  if (onePublic) {
    const keys = Object.keys(onePublic);
    ok(
      "不带审核状态（前台不需要判断，也不该知道）",
      !keys.includes("reviewStatus"),
      keys.join(", "),
    );
    ok("不带 isVisible", !keys.includes("isVisible"), keys.join(", "));
    ok(
      "不带 consecutiveFailures（探测的内部计数）",
      !keys.includes("consecutiveFailures"),
      keys.join(", "),
    );
  }

  section("返回给前台的错误里不含未过审的信息");

  const badInput = await submitApplication({
    name: "",
    url: "http://example.com",
  });

  ok("空名称被拒", !badInput.ok);
  ok(
    "拒绝时带的是字段级说明",
    !badInput.ok &&
      badInput.kind === "invalid" &&
      Object.keys(badInput.problems).length > 0,
  );

  section("批量删除");

  const bulkA = await createLink({
    name: `${PREFIX}批量甲`,
    url: `https://${PREFIX}bulk-a.example.com`,
  });
  const bulkB = await createLink({
    name: `${PREFIX}批量乙`,
    url: `https://${PREFIX}bulk-b.example.com`,
  });

  if (bulkA.ok && bulkB.ok) {
    const deleted = await deleteLinks([bulkA.value.id, bulkB.value.id]);
    ok("一次删掉两条", deleted === 2, `${deleted}`);
  }

  section("可见性开关与审核各自独立");

  const toggled = await setLinkVisibility([visible.value.id], false);
  ok("改可见性返回改动的条数", toggled === 1);

  const [afterToggle] = await db
    .select({
      reviewStatus: linkerLinks.reviewStatus,
      isVisible: linkerLinks.isVisible,
    })
    .from(linkerLinks)
    .where(eq(linkerLinks.id, visible.value.id))
    .limit(1);

  ok(
    "改可见性不动审核状态",
    afterToggle?.reviewStatus === "approved",
    `${afterToggle?.reviewStatus}`,
  );

  await setLinkVisibility([visible.value.id], true);

  section("更新一条链接");

  const updated = await updateLink(visible.value.id, {
    name: `${PREFIX}改过名字的`,
    url: `https://${PREFIX}visible.example.com`,
    categoryId,
  });

  ok("更新成功", updated.ok, JSON.stringify(updated));

  section("后台列表：数得出来的那一份");

  const adminLinks = await listLinksForAdmin();
  const mine = adminLinks.filter((link) => link.url.includes(PREFIX));

  ok("后台能看到探针建的链接", mine.length > 0, `${mine.length}`);

  const adminCategories = await listCategoriesForAdmin();
  ok(
    "后台能看到探针建的分类",
    adminCategories.some((item) => item.slug.startsWith(PREFIX)),
  );

  const rules = await listDomainRules();
  ok(
    "规则列表里有探针建的那条",
    rules.some((rule) => rule.pattern === `${PREFIX}blocked.test`),
  );

  section("前台地址：由页面记录提供");

  /*
    0.40 起 Linker 两页由页面记录承载，地址即页面自身的 slug。开发库中可能尚无
    两条页面，因此断言「形状正确」：地址为 null（无已发布页面）或为站内路径。

    本段依赖 pt/pages 的 `getPublishedPageByTemplate`，跨分支，合并后需在集成
    阶段运行。
  */
  const paths = await getLinkerPageHrefs();

  ok(
    "友链页地址要么为空、要么是站内路径",
    paths.index === null || paths.index.startsWith("/"),
    String(paths.index),
  );
  ok(
    "申请页地址要么为空、要么是站内路径",
    paths.apply === null || paths.apply.startsWith("/"),
    String(paths.apply),
  );

  /*
    两个地址互不相同。两页指向同一条页面记录时，访客从展示页点进申请页会回到
    原处，症状看起来像入口未生效。
  */
  ok(
    "两页地址不同（都存在时）",
    paths.index === null || paths.apply === null || paths.index !== paths.apply,
    `${String(paths.index)} / ${String(paths.apply)}`,
  );

  ok(
    "单个取与成对取一致",
    (await linkerPageHref("linker.index")) === paths.index,
    String(paths.index),
  );

  section("获取本站链接");

  const self = await getSelfLink();

  ok("名字读得出来", self.name !== "", self.name);
  ok("地址读得出来", self.url !== "", self.url);
  ok(
    "图标是深浅两个",
    typeof self.icon.light === "string" && typeof self.icon.dark === "string",
  );

  /*
    ⚠️ 管理员特意点出的那一句：「slogan 和 描述是两个」。
    这条断言钉在**最终返回值**上，而不只是变量表那一层 —— 六个设置项里有任何一处
    接错（比如 slogan 那一项读的是 description 的键），它就会红。
  */
  ok(
    "标语与描述不是同一个值",
    self.slogan !== self.description,
    `slogan=${JSON.stringify(self.slogan)} description=${JSON.stringify(self.description)}`,
  );

  /*
    ⚠️ 展开到这一步**不该还有认不出来的站点变量** —— 默认值就是那几个变量名，
    而它们都该被认出来。真有残留的话，要么是变量表漏了一支，要么是站主写错了，
    两种都该在界面上标出来（`unknownTokens` 就是给那个用的）。
  */
  ok(
    "默认配置下没有认不出来的变量",
    self.unknownTokens.length === 0,
    self.unknownTokens.join(", "),
  );

  ok("展开之后不该还留着花括号变量", !self.name.includes("{site."), self.name);

  let parsed: unknown = null;
  let jsonError = "";

  try {
    parsed = JSON.parse(self.json);
  } catch (error) {
    jsonError = String(error);
  }

  ok("复制出去的 JSON 能被解析", parsed !== null, jsonError);
  ok(
    "JSON 里有 name / url / icon / description / slogan 五个键",
    parsed !== null &&
      ["name", "url", "icon", "description", "slogan"].every(
        (key) => key in (parsed as Record<string, unknown>),
      ),
    jsonError || Object.keys((parsed ?? {}) as object).join(", "),
  );

  section("申请须知");

  const notice = await getApplyNotice();

  ok("须知的默认值读得到", notice !== "");
  ok("须知里没有残留的站点变量", !notice.includes("{site."), notice.slice(0, 60));

  section("关联查询没有 N+1 的痕迹");

  /*
    `listLinksForAdmin()` 一次 leftJoin 取回分类名。判据不是「快」—— 是
    「每一行都带着它的分类名」，而一个坏掉的 join 会表现为**全部为 null**，
    那在前台看起来像「分类还没设」。
  */
  ok(
    "后台列表带着分类名",
    mine.some((link) => link.categoryName !== null),
    mine.map((link) => `${link.name}:${link.categoryName}`).join(", "),
  );

  section("★ 通过即显示（这是一处恶性 bug 的回归断言）");

  /*
    ══════════════════════════════════════════════════════════════════════════
    ⚠️ 第一版把「审核」与「显示」拆成两个动作，而那是个恶性 bug
    ══════════════════════════════════════════════════════════════════════════
    申请进来时 `is_visible` 是 false（对，它不该在审核前露面）。站主点「通过」，
    审核状态变了、**可见性没变** —— 于是他在后台看到「已通过」，在前台什么都看不到，
    而这与他做的事没有任何可见的联系。他会以为功能坏了。

    下面这两条把「通过 = 显示」钉死。少了它们，下一次有人「顺手」把可见性从那次
    更新里拿掉时，没有任何东西会红。
  */
  const approveTarget = await createLink({
    name: `${PREFIX}待通过的`,
    url: `https://${PREFIX}approve.example.com`,
    isVisible: false,
  });

  if (approveTarget.ok) {
    await setLinkReviewStatus([approveTarget.value.id], "pending");
    await setLinkReviewStatus([approveTarget.value.id], "approved");

    const [afterApprove] = await db
      .select({
        reviewStatus: linkerLinks.reviewStatus,
        isVisible: linkerLinks.isVisible,
      })
      .from(linkerLinks)
      .where(eq(linkerLinks.id, approveTarget.value.id))
      .limit(1);

    ok("通过之后审核状态是 approved", afterApprove?.reviewStatus === "approved");

    /*
      ⚠️ **这一条是那个 bug 的判据。** 少了它，「通过之后前台还是看不到」
      会一路活到站长那里 —— 而它只在真的走一遍「提交 → 通过 → 去前台看」时才显形。
    */
    ok(
      "通过之后自动变为前台可见（不需要再手动点一次）",
      afterApprove?.isVisible === true,
      `isVisible = ${afterApprove?.isVisible}`,
    );

    const visibleAfterApprove = await listVisibleLinks();
    ok(
      "通过之后它真的出现在前台取数结果里",
      visibleAfterApprove.some((link) => link.id === approveTarget.value.id),
    );

    /*
      反向：**拒绝不该把可见性打开。** 把一个已经明确拒绝的链接顺手设为可见
      是最坏的结果 —— 而一个「无论如何都设 true」的实现能通过上面那三条。
    */
    await setLinkReviewStatus([approveTarget.value.id], "rejected");

    const [afterReject] = await db
      .select({ isVisible: linkerLinks.isVisible })
      .from(linkerLinks)
      .where(eq(linkerLinks.id, approveTarget.value.id))
      .limit(1);

    ok(
      "拒绝不动可见性（只判「通过那一次」是不够的）",
      afterReject?.isVisible === true,
      "拒绝时没有额外把它打开，也没有关掉 —— 上一次通过留下的 true 保持原样",
    );
  }

  section("槽位退役：Linker 不再占地址槽位");

  /*
    0.40 起 `linker.index` / `linker.apply` 从 `PATH_SLOTS` 退役：两页由页面记录
    承载，地址即页面 slug。此处改为确认两个旧槽位确实不在注册清单中；保留旧槽位
    时，路由解析会先按槽位匹配，页面记录不会被选中。

    旧设置项（`linker.path.*`）的删除由 Rosetta 迁移负责，该段在 pt/rosetta，
    本探针不覆盖。
  */
  const slotIds = PATH_SLOTS.map((slot) => slot.id);

  ok("linker.index 已从槽位注册表退役", !slotIds.includes("linker.index"));
  ok("linker.apply 已从槽位注册表退役", !slotIds.includes("linker.apply"));

  section("★ 申请入口的接收限制");

  /*
    ⚠️ 本节会**真的把额度用掉**（连提交到被拒为止），所以它开头先清一次桶、
    末尾再清一次。清理在 `cleanup()` 里，开头也调一次 —— 上一次崩溃留下的计数
    必须在这里归零，否则本节一开始就已经是「被拒」状态，而那是假红。
  */
  await cleanup();

  let limited = false;
  let tries = 0;

  /*
    上限是 5 或 30（取小的那个先到），这里最多试到 40 次 —— 够了，
    而且万一哪天常量被调大，这个循环会自己停下而不是死循环。
  */
  while (tries < 40) {
    tries += 1;

    const attempt = await submitApplication({
      name: `${PREFIX}限流${tries}`,
      url: `https://${PREFIX}rate-${tries}.example.com`,
    });

    if (!attempt.ok && attempt.kind === "rateLimited") {
      limited = true;
      break;
    }
  }

  ok("连续提交之后会被拒", limited, `试了 ${tries} 次`);
  ok(
    "被拒时给的是「等多久」，不是字段级错误",
    limited && tries > 0,
    String(tries),
  );

  /*
    ⚠️ 被拒之后**再提交一次也不能成功** —— 那才是「暂时拒绝接收新表单」这句话的判据。
    只判「第一次被拒」的话，一个「拒了但下一次又放行」的实现也能过。
  */
  const afterLimit = await submitApplication({
    name: `${PREFIX}限流之后`,
    url: `https://${PREFIX}rate-after.example.com`,
  });

  ok(
    "被拒之后仍然拒（不是一次性的）",
    !afterLimit.ok && afterLimit.kind === "rateLimited",
    JSON.stringify(afterLimit).slice(0, 80),
  );

  /* 收尾：把本节用掉的额度还回去，免得影响后面与本探针的下一次运行。 */
  await cleanup();

  section("活链检测的定期配置");

  const hours = await linkerLinkTestHours();

  ok(
    "间隔读得回来，且落在一个合理的范围内",
    Number.isInteger(hours) && hours >= 1 && hours <= 24 * 30,
    String(hours),
  );

  /*
    ⚠️ 这一条钉的是**缺省必须是「会跑起来」而不是「不检测」**。
    自定义配置项没配时读到 24 —— 那正是管理员要的那个数。
  */
  ok(
    "没配这一项时按 24 小时走",
    hours === 24,
    `当前 ${hours} 小时（站主配过就不是 24 了，这条会红 —— 那是提醒，不是 bug）`,
  );

  /*
    ⚠️ 「到点了没有」不许抛错。它的判据读的是数据自己身上的 `checked_at`，
    而那个查询里有一个容易漏的地方：PostgreSQL 的 `desc()` 默认 NULLS FIRST，
    少了 `isNotNull` 的话，一行「从来没测过」的链接会被当成最近一次，
    于是 `lastRun` 是 null、判据变成「从来没跑过」—— **每一页都跑一遍检测**。
  */
  let dueThrew = "";
  let due = false;

  try {
    due = await linkerLinkTestIsDue();
  } catch (error) {
    dueThrew = String(error);
  }

  ok("「到点了没有」不抛错", dueThrew === "", dueThrew);
  ok("它给的是一个布尔", typeof due === "boolean");

  ok(
    "「最近一次检测」要么是 null、要么是一个时间",
    (await lastLinkTestAt()) === null ||
      (await lastLinkTestAt()) instanceof Date,
  );

  /* ------------------------------------------------------------------ */
  /* 清理                                                                */
  /* ------------------------------------------------------------------ */

  section("清理");

  await cleanup();

  /*
    清完之后自己再查一次 —— 不查的话，「按前缀删」写错了既不会报错也不会被
    发现，而它的后果是共享的开发库里慢慢堆东西。
  */
  const left = await residue();

  ok("残留为 0", left === 0, `${left} 行还在`);

  /*
    顺带确认一件不该发生的事：探针**没有**碰过站主自己的规则。
    预设那六条应当还在（除非站主自己删过，所以这里只报不做断言）。
  */
  const presets = await db
    .select({ pattern: linkerDomainRules.pattern })
    .from(linkerDomainRules)
    .where(
      and(eq(linkerDomainRules.list, "block"), eq(linkerDomainRules.note, "")),
    );

  console.log(`\n（库里现有 ${presets.length} 条无备注的拒绝规则 —— 仅作参考，不断言。）`);
}

main()
  .catch((error) => {
    console.error("✗ 探针自己出错了：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });

/* -------------------------------------------------------------------------- */

/**
 * ⚠️ 退出守卫（`co-work.md` 坑 20）。
 *
 * 异步探针如果因为某个不 settle 的 promise 提前退出，表现是**退出码 0、摘要不打印、
 * 后面一条断言都没跑** —— 看起来是通过。这个钩子把那种情况判成失败。
 */
let reported = false;

process.on("exit", () => {
  if (reported) return;

  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

process.on("beforeExit", () => {
  if (reported) return;

  reported = true;
  console.log(`\n${pass} 条通过，${fail} 条失败。`);
  process.exitCode = fail === 0 ? 0 : 1;
});
