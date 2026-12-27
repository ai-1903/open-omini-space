/**
 * Live Text 的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-live-text.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是三件「错了也不会报错」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 1. **已发布就有日期。** 读路径的 `where` 里钉着状态与日期非空两个条件，写入这一
 *    侧漏了日期时，表现是「后台看得到、前台翻不到」—— 那一条后面永远取不回来，
 *    而列表上看不出少了谁。
 * 2. **对话人不会串位。** 保存详情时把「提交顺序」映射成「库里的 id」，一旦错位，
 *    表现是几个对话人的名字互相换了。不报错，也看不出是错的。
 * 3. **详情是整体替换。** 第二次保存之后，第一次的段落不该还在。
 *
 * ⚠️ 夹具用**固定前缀**（`probe-live-text-`），跑完按前缀精确自清并打印残留数。
 * 前缀必须固定：上一次崩溃留下的行，下一次开头要能顺手清掉。
 *
 * ⚠️ 这是**开发库**（5433），是多个协作者共用的。所以只碰自己建的、带前缀的那些
 * 行，结束前删干净并打印残留；残留不为 0 时退出码是 1。
 */

// ⚠️ 必须在任何读 `process.env` 的模块之前 —— `lib/db/client.ts` 在模块作用域里
// 就把 `DATABASE_URL` 读走了，晚一步的 import 会先撞上「没配」并抛错。
import "dotenv/config";

import { eq, like } from "drizzle-orm";

import { closeDb, db } from "../src/lib/db/client";
import {
  liveTextMessages,
  liveTextParts,
  liveTextSpeakers,
  liveTexts,
} from "../src/lib/db/schema";
import {
  createLiveText,
  deleteLiveTexts,
  getLiveTextDetail,
  getLiveTextForAdmin,
  listPublishedLiveTexts,
  pickRandomLiveText,
  parseLiveTextDetailInput,
  parseLiveTextInput,
  saveLiveTextDetail,
  setLiveTextStatus,
  updateLiveText,
} from "../src/lib/live-text/service";

/** ⚠️ 固定前缀，不要改成带时间戳的。 */
const PREFIX = "probe-live-text-";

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
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

/** 一条最小的、能过闸的一言输入。 */
function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    content: `${PREFIX}一句话`,
    status: "draft",
    source: "《探针》",
    author: "探针",
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/* 自清                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 按前缀删掉探针造的一切。
 *
 * ⚠️ 判据只用**探针自己能控制的东西**：`content` 的前缀。**不按作者或出处删** ——
 * 那两样可能与站主的真实数据重名，而那种误删的症状是「本站自己的某样东西突然不见了」。
 *
 * 📌 段落、对话人与消息不必单独删：三条外键上都是 `on delete cascade`。
 */
async function cleanup(): Promise<void> {
  await db.delete(liveTexts).where(like(liveTexts.content, `${PREFIX}%`));
}

/** 带前缀的残留行数。 */
async function residue(): Promise<number> {
  const rows = await db
    .select({ id: liveTexts.id })
    .from(liveTexts)
    .where(like(liveTexts.content, `${PREFIX}%`));

  return rows.length;
}

/* -------------------------------------------------------------------------- */
/* 主流程                                                                      */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  await cleanup();

  /* ── 一、校验（纯函数，不连库） ──────────────────────────────────────── */
  section("一、校验");

  ok(
    "正文字段为空时不放行",
    !parseLiveTextInput(baseInput({ content: "" })).ok,
  );

  ok(
    "正文只有空白时不放行",
    !parseLiveTextInput(baseInput({ content: "   \n  " })).ok,
  );

  /*
    400 字节整好过、401 被拒。⚠️ 用汉字测，因为「按字节而不是按字符」这件事只有
    在非 ASCII 上才判得出来 —— 纯 ASCII 输入下两种数法给出同一个结论。
  */
  ok(
    "正文 400 字节通过",
    parseLiveTextInput(baseInput({ content: "一".repeat(133) + "a" })).ok,
  );

  ok(
    "正文 401 字节被拒",
    !parseLiveTextInput(baseInput({ content: "一".repeat(134) })).ok,
  );

  ok(
    "出处 60 字节以内通过",
    parseLiveTextInput(baseInput({ source: "一".repeat(20) })).ok,
  );

  ok(
    "出处超 60 字节被拒",
    !parseLiveTextInput(baseInput({ source: "一".repeat(21) })).ok,
  );

  ok(
    "状态取值不在表里时被拒",
    !parseLiveTextInput(baseInput({ status: "archived" })).ok,
  );

  ok(
    "出处与作者都可以留空",
    parseLiveTextInput(baseInput({ source: "", author: "" })).ok,
  );

  ok(
    "作者头像是 http:// 时被拒",
    !parseLiveTextInput(baseInput({ authorAvatarUrl: "http://a.example/x.png" })).ok,
  );

  ok(
    "作者头像是 https:// 时通过",
    parseLiveTextInput(baseInput({ authorAvatarUrl: "https://a.example/x.png" })).ok,
  );

  /* ── 二、详情的归一化 ────────────────────────────────────────────────── */

  section("二、详情的归一化");

  const blankDetail = parseLiveTextDetailInput({
    speakers: [],
    parts: [
      { kind: "markdown", content: "   " },
      { kind: "chat", content: "", messages: [{ kind: "text", content: "" }] },
    ],
  });

  ok("空段落与空对话段都被判为「能收」", blankDetail.ok);

  ok(
    "内容为空的正文段被丢掉",
    blankDetail.ok && blankDetail.value.parts.length === 0,
    blankDetail.ok ? `还剩 ${blankDetail.value.parts.length} 段` : "被判为不能收",
  );

  const orphanSpeaker = parseLiveTextDetailInput({
    speakers: [{ key: "a", name: "甲" }, { key: "b", name: "乙" }],
    parts: [
      {
        kind: "chat",
        content: "",
        messages: [{ speakerKey: "a", kind: "text", content: "只有甲说话" }],
      },
    ],
  });

  ok(
    "没被任何消息引用的对话人被丢掉",
    orphanSpeaker.ok && orphanSpeaker.value.speakers.length === 1,
    orphanSpeaker.ok ? `还剩 ${orphanSpeaker.value.speakers.length} 个` : "被判为不能收",
  );

  const danglingReference = parseLiveTextDetailInput({
    speakers: [{ key: "a", name: "甲" }],
    parts: [
      {
        kind: "chat",
        content: "",
        messages: [{ speakerKey: "zzz", kind: "text", content: "指向不存在的人" }],
      },
    ],
  });

  ok(
    "消息指向不存在的对话人时被拒",
    !danglingReference.ok,
    "这一条不能默默改成「没有说话人」",
  );

  const duplicateKey = parseLiveTextDetailInput({
    speakers: [{ key: "a", name: "甲" }, { key: "a", name: "乙" }],
    parts: [
      {
        kind: "chat",
        content: "",
        messages: [{ speakerKey: "a", kind: "text", content: "说话" }],
      },
    ],
  });

  ok("两个对话人用同一个键时被拒", !duplicateKey.ok);

  const emptySpeakerName = parseLiveTextDetailInput({
    speakers: [{ key: "a", name: "" }],
    parts: [
      {
        kind: "chat",
        content: "",
        messages: [{ speakerKey: "a", kind: "text", content: "不说话的人" }],
      },
    ],
  });

  ok(
    "对话人的名字允许为空",
    emptySpeakerName.ok,
    "没填名字的在前台显示为兜底文案，是显示层的事",
  );

  /* ── 三、写与读（连库） ──────────────────────────────────────────────── */

  section("三、写与读");

  const draft = await createLiveText(baseInput({ content: `${PREFIX}草稿` }));

  if (!draft.ok) {
    ok("能新建一条草稿", false, JSON.stringify(draft.problems));
    return;
  }

  ok("能新建一条草稿", true);
  ok("草稿的发布时间为空", draft.value.publishedAt === null);

  const published = await createLiveText(
    baseInput({ content: `${PREFIX}直接发布`, status: "published" }),
  );

  ok(
    "可以直接新建一条已发布的",
    published.ok && published.value.publishedAt !== null,
  );

  const publishedId = published.ok ? published.value.id : "";

  const detailOfDraft = await getLiveTextDetail(draft.value.id);

  ok(
    "前台取不到草稿的详情",
    detailOfDraft === null,
    "前台拿不到草稿是判据，不是副作用",
  );

  ok(
    "前台取得到已发布的详情",
    (await getLiveTextDetail(publishedId)) !== null,
  );

  const page = await listPublishedLiveTexts({ limit: 50 });

  ok(
    "前台列表里没有草稿",
    !page.items.some((item) => item.id === draft.value.id),
  );

  ok(
    "前台列表里有刚发布的那一条",
    page.items.some((item) => item.id === publishedId),
    "发布时间倒序，它应当在最前面",
  );

  /* ── 四、详情：整体替换与对话人映射 ──────────────────────────────────── */

  section("四、详情");

  const firstSave = await saveLiveTextDetail(publishedId, {
    speakers: [
      { key: "s1", name: "第一位", isSender: false },
      { key: "s2", name: "第二位", isSender: true },
      { key: "s3", name: "第三位", isSender: false },
    ],
    parts: [
      { kind: "markdown", content: "# 一段标题\n\n正文。" },
      {
        kind: "chat",
        content: "",
        messages: [
          { speakerKey: "s1", kind: "text", content: "第一句" },
          { speakerKey: "s2", kind: "text", content: "第二句" },
          { speakerKey: "s3", kind: "text", content: "第三句" },
        ],
      },
    ],
  });

  ok(
    "能保存详情",
    firstSave.ok,
    firstSave.ok ? "" : JSON.stringify(firstSave.problems),
  );

  const detail = await getLiveTextForAdmin(publishedId);
  const speakerNameById = new Map(
    (detail?.speakers ?? []).map((speaker) => [speaker.id, speaker.name]),
  );

  ok("后台取得到详情", detail !== null);
  ok("两段都在", detail?.parts.length === 2);

  /*
    ⚠️ 这一条是本探针的重点之一。三条消息各自属于一个不同的对话人，顺序也刻意与
    对话人的顺序错开 —— 映射一旦错位，这里就会看到「第一句」的说话人写着「第二位」。
  */
  const chat = detail?.parts.find((part) => part.kind === "chat");

  ok(
    "三条消息都在，顺序与提交一致",
    chat?.messages.map((message) => message.content).join(",") ===
      "第一句,第二句,第三句",
    chat?.messages.map((message) => message.content).join(","),
  );

  ok(
    "每条消息都挂在提交时指定的那个对话人上",
    chat?.messages
      .map((message) => speakerNameById.get(message.speakerId ?? ""))
      .join(",") === "第一位,第二位,第三位",
    chat?.messages
      .map((message) => speakerNameById.get(message.speakerId ?? ""))
      .join(","),
  );

  const strangerDetail = await getLiveTextDetail(publishedId);
  const strangerChat = strangerDetail?.parts.find((part) => part.kind === "chat");

  ok(
    "前台拿到的左右由对话人推出",
    strangerChat?.messages.map((message) => message.align).join(",") ===
      "left,right,left",
    strangerChat?.messages.map((message) => message.align).join(","),
  );

  ok(
    "前台拿到的对话人名是可直接渲染的值",
    strangerChat?.messages.map((message) => message.speaker).join(",") ===
      "第一位,第二位,第三位",
  );

  /*
    ⚠️ 第二份详情**换掉了对话人**，而且只留一个。第一版那三位必须一个不剩 ——
    整体替换漏掉对话人那一半时，旧的三个会留在库里，而症状是「前台某几条消息挂
    着早就删掉的人」，后台编辑器里看不到它们。
  */
  const secondSave = await saveLiveTextDetail(publishedId, {
    speakers: [{ key: "t1", name: "另一个", isSender: false }],
    parts: [
      { kind: "markdown", content: "换了一整份详情。" },
      {
        kind: "chat",
        content: "",
        messages: [{ speakerKey: "t1", kind: "text", content: "只剩我" }],
      },
    ],
  });

  ok("能再保存一次详情", secondSave.ok);

  const replaced = await getLiveTextForAdmin(publishedId);

  ok(
    "段落是整体替换，不是追加",
    replaced?.parts.length === 2 &&
      replaced.parts[0]?.kind === "markdown" &&
      replaced.parts[0]?.content === "换了一整份详情。",
    `还剩 ${replaced?.parts.length} 段`,
  );

  const orphanCheck = await db
    .select({ id: liveTextSpeakers.id, name: liveTextSpeakers.name })
    .from(liveTextSpeakers)
    .where(eq(liveTextSpeakers.textId, publishedId));

  ok(
    "上一版的对话人被清掉，只剩这一版的",
    orphanCheck.length === 1 && orphanCheck[0]?.name === "另一个",
    `还剩 ${orphanCheck.length} 个：${orphanCheck.map((row) => row.name).join(",")}`,
  );

  /* ── 五、发布状态的联动 ──────────────────────────────────────────────── */

  section("五、发布状态的联动");

  const beforeUnpublish = replaced?.text.publishedAt ?? null;

  await setLiveTextStatus([publishedId], "draft");

  const asDraft = await getLiveTextForAdmin(publishedId);

  ok(
    "转回草稿之后前台取不到",
    (await getLiveTextDetail(publishedId)) === null,
  );

  ok(
    "转回草稿不动发布时间",
    asDraft?.text.publishedAt?.getTime() === beforeUnpublish?.getTime(),
    "那是「这条是什么时候说的」，不是「最后一次点发布的时间」",
  );

  await setLiveTextStatus([publishedId], "published");

  const republished = await getLiveTextForAdmin(publishedId);

  ok(
    "重新发布之后时间不变",
    republished?.text.publishedAt?.getTime() === beforeUnpublish?.getTime(),
    "改个错字再发一次不该把它顶到最前面",
  );

  ok(
    "重新发布之后前台又取得到",
    (await getLiveTextDetail(publishedId)) !== null,
  );

  const edited = await updateLiveText(publishedId, {
    ...baseInput({ content: `${PREFIX}改过的正文`, status: "published" }),
  });

  ok("能改基本字段", edited.ok);
  ok(
    "改完之后正文与发布时间都对",
    edited.ok &&
      edited.value.content === `${PREFIX}改过的正文` &&
      edited.value.publishedAt?.getTime() === beforeUnpublish?.getTime(),
  );

  /* ── 六、随机取一条 ──────────────────────────────────────────────────── */

  section("六、随机取一条");

  const picked = await pickRandomLiveText();

  ok("随机取得到一条", picked !== null);

  /*
    ⚠️ 连取多次，断言**从来没有取到那条草稿**。单取一次是判不出来的 ——
    草稿恰好没被抽中与「它根本不该进候选」表现一样。
  */
  let sawDraft = false;

  for (let index = 0; index < 30; index += 1) {
    const one = await pickRandomLiveText();
    if (one?.id === draft.value.id) sawDraft = true;
  }

  ok("连取 30 次都没有取到草稿", !sawDraft);

  /* ── 七、删除 ────────────────────────────────────────────────────────── */

  section("七、删除");

  const childrenGone = async (): Promise<number> => {
    const [parts, speakers, messages] = await Promise.all([
      db.select({ id: liveTextParts.id }).from(liveTextParts).where(eq(liveTextParts.textId, publishedId)),
      db.select({ id: liveTextSpeakers.id }).from(liveTextSpeakers).where(eq(liveTextSpeakers.textId, publishedId)),
      db
        .select({ id: liveTextMessages.id })
        .from(liveTextMessages)
        .innerJoin(liveTextParts, eq(liveTextMessages.partId, liveTextParts.id))
        .where(eq(liveTextParts.textId, publishedId)),
    ]);

    return parts.length + speakers.length + messages.length;
  };

  const beforeDelete = await childrenGone();
  ok("删之前确实有子行", beforeDelete > 0, `${beforeDelete} 行`);

  const removed = await deleteLiveTexts([publishedId, draft.value.id]);

  ok("批量删除返回删掉的条数", removed === 2, `实际 ${removed}`);

  ok("删除之后子行跟着没了", (await childrenGone()) === 0);

  /* ── 清理 ────────────────────────────────────────────────────────────── */

  section("清理");

  await cleanup();

  const left = await residue();

  ok("残留为 0", left === 0, `${left} 行还在`);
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
 * ⚠️ 退出守卫。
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
