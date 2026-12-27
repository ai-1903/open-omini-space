/**
 * 存储目标配置面的集成验证：凭据封存、读接口不泄密、写入侧校验，以及相册入库
 * 的来源约束。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-storage-credentials.ts
 *
 * 不需要任何 S3 环境变量。本探针不连桶、不发请求，验的是配置面本身：
 * 密钥进库之前是否已被封印、读接口是否会交出该值、写入侧是否拦得住。
 * 与 probe-storage-s3.ts（直接驱动后端，验请求形态）和 probe-storage-targets.ts
 * （往表里插一行再走完整条读写链）不重复。
 *
 * 对应 docs/air-data.md 第 8.2 节的验收判据第 8 条（凭据在库里是 enc:v2: 开头的密文），
 * 并覆盖第 10.1 节 D3（连通性测试）与 D8（相册入库校验来源对象）。
 *
 * 文件名保留 credentials：方案第 8.3 节的探针清单以此名列出，改名会让清单与往来信件
 * 同时失效。覆盖面比名字宽，第九节验的是相册入库路径，读到此处不必意外。
 *
 * 硬约束：本探针连的是开发库，而开发库是多个协作者共用的。插入的行全部带
 * PROBE_PREFIX 标记的名称，结束后按标记删除；夹具（媒体行与相册行）同样按标记回收。
 * 不触碰任何既有行。
 *
 * 要证的九件事：
 *
 *   一、必填四项缺任意一项都被拒，且 fieldErrors 的键与表单字段名一致。
 *   二、region 留空存成 auto，而不是空串。
 *   三、密钥在库里以 enc:v2: 开头。
 *   四、读接口既不含明文密钥，也不含密文，只有 hasSecret 一个布尔。
 *   五、编辑时留空不重封，密文逐字节不变。
 *   六、把仍有相册照片的目标改成公有读被拒，带确认标记之后放行。
 *   七、启用与停用会立刻反映到存储层读到的目标列表上（缓存失效生效）。
 *   八、解析不了的地址落到 `unreachable`，且失败详情里不含凭据。
 *   九、相册入库只放行私有读写目标与本地里的媒体。
 */

import "dotenv/config";

import { eq, like } from "drizzle-orm";

import { db } from "@/lib/db";
import { galleryPhotos, media, mediaCollections, storageBackends } from "@/lib/db/schema";
import {
  countPhotosInBackend,
  createStorageBackend,
  getStorageBackend,
  getStorageFallbackNotice,
  listStorageBackendsForAdmin,
  listStorageTargetOptions,
  setStorageBackendEnabled,
  testStorageBackend,
  updateStorageBackend,
} from "@/lib/services/storage-backends";
import { addPhotosFromMedia } from "@/lib/services/gallery";
import { listStorageTargets } from "@/lib/services/storage-targets";
import { openValue } from "@/lib/keyring";
import type { StorageBackendInput } from "@/lib/validation/storage-backends";

let pass = 0;
let failed = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass++;
    console.log(`  ok    ${label}`);
    return;
  }

  failed++;
  console.error(`  FAIL  ${label}${detail === "" ? "" : `  (${detail})`}`);
}

function section(name: string): void {
  console.log(`\n${name}`);
}

/** 插入的行都带此前缀，回收时按前缀匹配。同一时刻只应有一份探针运行。 */
const PROBE_PREFIX = "probe-credentials-";

const TEST_SECRET = "secret-abcdefghijklmnop-0123456789";
const SECOND_SECRET = "secret-replaced-zyxwvutsrq-9876543210";

const BASE_INPUT: StorageBackendInput = {
  label: `${PROBE_PREFIX}main`,
  endpoint: "https://probe-account.r2.cloudflarestorage.com",
  bucket: "probe-bucket",
  region: "auto",
  accessKeyId: "probe-access-key-id",
  secretAccessKey: TEST_SECRET,
  pathPrefix: "",
  access: "private",
  enabled: true,
};

/** 清掉本探针造出的全部行。顺序由外键决定：相册 -> 媒体 -> 目标。 */
async function cleanup(): Promise<void> {
  /*
    先按文件名前缀回收媒体行。不能只按 backend_id 找：第九节会造一条 backend_id 为空的
    媒体行，此类行不属于任何目标，只按外键找会漏掉。
  */
  const byName = await db
    .select({ id: media.id })
    .from(media)
    .where(like(media.filename, `${PROBE_PREFIX}%`));

  for (const { id } of byName) {
    await db.delete(galleryPhotos).where(eq(galleryPhotos.mediaId, id));
  }

  await db.delete(media).where(like(media.filename, `${PROBE_PREFIX}%`));

  const rows = await db
    .select({ id: storageBackends.id })
    .from(storageBackends)
    .where(like(storageBackends.label, `${PROBE_PREFIX}%`));

  for (const { id } of rows) {
    const mediaRows = await db
      .select({ id: media.id })
      .from(media)
      .where(eq(media.backendId, id));

    for (const mediaRow of mediaRows) {
      await db
        .delete(galleryPhotos)
        .where(eq(galleryPhotos.mediaId, mediaRow.id));
    }

    await db.delete(media).where(eq(media.backendId, id));
    await db.delete(storageBackends).where(eq(storageBackends.id, id));
  }
}

/** 夹具需要一个媒体分类的外键。取库中第一条即可，本探针只读，不建分类。 */
async function firstCollectionId(): Promise<string | null> {
  const [row] = await db
    .select({ id: mediaCollections.id })
    .from(mediaCollections)
    .limit(1);

  return row?.id ?? null;
}

async function readSecret(id: string): Promise<string> {
  const [row] = await db
    .select({ secretAccessKey: storageBackends.secretAccessKey })
    .from(storageBackends)
    .where(eq(storageBackends.id, id))
    .limit(1);

  return row?.secretAccessKey ?? "";
}

async function main(): Promise<void> {
  await cleanup();

  section("一、必填四项缺任意一项都被拒");

  for (const field of [
    "endpoint",
    "bucket",
    "accessKeyId",
    "secretAccessKey",
  ] as const) {
    const result = await createStorageBackend({ ...BASE_INPUT, [field]: "" });

    check(
      `${field} 为空时被拒`,
      !result.ok && Boolean(result.fieldErrors?.[field]),
      result.ok ? "本应被拒却通过了" : JSON.stringify(result.fieldErrors),
    );
  }

  const badEndpoint = await createStorageBackend({
    ...BASE_INPUT,
    endpoint: "probe-account.r2.cloudflarestorage.com",
  });

  check(
    "endpoint 不是完整地址时被拒",
    !badEndpoint.ok && Boolean(badEndpoint.fieldErrors?.endpoint),
    badEndpoint.ok ? "本应被拒却通过了" : "",
  );

  section("二、region 留空存成 auto");

  const created = await createStorageBackend({ ...BASE_INPUT, region: "" });

  if (!created.ok) {
    console.error(`  创建失败，后续无法进行：${created.message}`);
    process.exit(1);
  }

  const id = created.id;

  const afterCreate = await getStorageBackend(id);
  check(
    "region 存成 auto",
    afterCreate?.region === "auto",
    `实际是 ${String(afterCreate?.region)}`,
  );
  check(
    "pathPrefix 与 endpoint 已归一",
    afterCreate?.pathPrefix === "" &&
      afterCreate?.endpoint === BASE_INPUT.endpoint,
    JSON.stringify(afterCreate),
  );

  section("三、密钥在库里以 enc:v2: 开头");

  const stored = await readSecret(id);

  check(
    "库里是密文",
    stored.startsWith("enc:v2:"),
    stored.slice(0, 16),
  );
  check("库里不是明文", !stored.includes(TEST_SECRET));
  check(
    "密文解得回原值",
    (await openValue(stored)) === TEST_SECRET,
  );

  section("四、读接口不吐凭据");

  const list = await listStorageBackendsForAdmin();
  const row = list.find((item) => item.id === id);
  const serialized = JSON.stringify(list);

  check("列表里有该行", Boolean(row));
  check("行里不含 secretAccessKey 字段", row !== undefined && !("secretAccessKey" in row));
  check("hasSecret 为真", row?.hasSecret === true);
  check("整份结果不含明文密钥", !serialized.includes(TEST_SECRET));
  check("整份结果不含密文", !serialized.includes("enc:v2:"));

  const single = await getStorageBackend(id);
  check(
    "单行读同样不含密钥",
    single !== null && !JSON.stringify(single).includes(TEST_SECRET),
  );

  section("五、编辑时留空不重封");

  const before = await readSecret(id);

  const kept = await updateStorageBackend(id, {
    ...BASE_INPUT,
    region: "",
    label: `${PROBE_PREFIX}renamed`,
    secretAccessKey: "",
  });

  check("留空的更新通过", kept.ok, kept.ok ? "" : kept.message);

  const unchanged = await readSecret(id);
  check(
    "密文逐字节不变",
    unchanged === before,
    `${before.slice(0, 20)} -> ${unchanged.slice(0, 20)}`,
  );

  const replaced = await updateStorageBackend(id, {
    ...BASE_INPUT,
    region: "",
    label: `${PROBE_PREFIX}renamed`,
    secretAccessKey: SECOND_SECRET,
  });

  check("填了新密钥的更新通过", replaced.ok, replaced.ok ? "" : replaced.message);

  const newest = await readSecret(id);
  check("填了新值之后密文改变", newest !== before);
  check("新密文解得回新值", (await openValue(newest)) === SECOND_SECRET);

  section("六、公有读的拦截");

  check("初始照片数为 0", (await countPhotosInBackend(id)) === 0);

  const noPhotos = await updateStorageBackend(id, {
    ...BASE_INPUT,
    region: "",
    label: `${PROBE_PREFIX}renamed`,
    secretAccessKey: "",
    access: "public-read",
  });

  check("照片数为 0 时可以直接改成公有读", noPhotos.ok, noPhotos.ok ? "" : noPhotos.message);

  const backToPrivate = await updateStorageBackend(id, {
    ...BASE_INPUT,
    region: "",
    label: `${PROBE_PREFIX}renamed`,
    secretAccessKey: "",
    access: "private",
  });

  check("改回私有读写", backToPrivate.ok, backToPrivate.ok ? "" : backToPrivate.message);

  const collectionId = await firstCollectionId();

  if (collectionId === null) {
    console.error("  开发库中无媒体分类，跳过夹具部分。");
  } else {
    const [mediaRow] = await db
      .insert(media)
      .values({
        collectionId,
        filename: `${PROBE_PREFIX}fixture.webp`,
        url: `/uploads/probe/${PROBE_PREFIX}fixture.webp`,
        backendId: id,
        mimeType: "image/webp",
        sizeBytes: 1024,
      })
      .returning({ id: media.id });

    /*
      瀑布流依赖四个值排版，因此四者在表上是 notNull 且无默认值，夹具必须给全。
      占位地址取本站媒体路径的形状，与 media.url 同一套；本探针不发请求，所以
      该地址指向的文件不必真实存在。
    */
    await db.insert(galleryPhotos).values({
      mediaId: mediaRow.id,
      width: 1920,
      height: 1080,
      thumbUrl: `/uploads/probe/${PROBE_PREFIX}thumb.webp`,
      mediumUrl: `/uploads/probe/${PROBE_PREFIX}medium.webp`,
    });

    check("夹具算得进照片数", (await countPhotosInBackend(id)) === 1);

    const blocked = await updateStorageBackend(id, {
      ...BASE_INPUT,
      region: "",
      label: `${PROBE_PREFIX}renamed`,
      secretAccessKey: "",
      access: "public-read",
    });

    check(
      "仍有照片时改成公有读被拒",
      !blocked.ok && blocked.fieldErrors?.access !== undefined,
      blocked.ok ? "本应被拒却通过了" : blocked.message,
    );

    const confirmed = await updateStorageBackend(
      id,
      {
        ...BASE_INPUT,
        region: "",
        label: `${PROBE_PREFIX}renamed`,
        secretAccessKey: "",
        access: "public-read",
      },
      { confirmPublicRead: true },
    );

    check("带确认标记之后放行", confirmed.ok, confirmed.ok ? "" : confirmed.message);
  }

  section("七、停用与缓存失效");

  const enabled = await listStorageTargets();
  check(
    "启用的目标出现在存储层读到的列表里",
    enabled.some((target) => target.id === id),
    "停用之前应当能看到",
  );

  const disabled = await setStorageBackendEnabled(id, false);
  check("停用动作成功", disabled.ok, disabled.ok ? "" : disabled.message);

  const afterDisable = await listStorageTargets();
  /*
    停用之后要分开验两件事。

    原先的断言是「listStorageTargets() 里不再有该目标」，与契约相反：存储层的读取路径
    刻意保留停用的目标（说明见 listStorageTargets，来由是 2026-09-25 探针查出的一次事故 ——
    停用一个目标若让名下对象既读不到也删不掉，管理员换桶时最自然的动作会把旧内容变成 404）。
    契约是 enabled 只参与写入的选取。

    因此改为两条：读取路径仍在但标记已翻（验缓存失效），写入候选里不再出现
    （验「不再被选中」）。
  */
  check(
    "停用之后缓存已失效：读取路径仍有该目标，enabled 已为 false",
    afterDisable.some((target) => target.id === id && !target.enabled),
    "缓存未失效时读到的仍是停用前的一份",
  );

  check(
    "停用之后不再出现在写入候选里（enabled 只参与写入选取）",
    !(await listStorageTargetOptions()).some((option) => option.id === id),
    "写入候选按 enabled 过滤",
  );

  const listedAfterDisable = await listStorageBackendsForAdmin();
  check(
    "停用之后后台列表里仍然在",
    listedAfterDisable.some((item) => item.id === id && !item.enabled),
  );

  /*
    不要给本探针加「目标不可达就退 2（未执行）」的前置。

    本探针的目标全部由本文件造出（probe-credentials- 前缀），不依赖配置里的真实对象
    存储；而下面一节刻意用 `.invalid`（RFC 2606 保留域）当目标，并断言 unreachable
    分类。此种前置会把本探针的夹具判成「未执行」，于是本文件永远退 2 —— 加一条不可能
    通过的检查，比不加更坏。

    前置条件的判定归更高一层：缺开发库时整批探针记未执行，不在此处做。
  */
  section("八、连通性测试与提示文案");

  /*
    本节点一个解析不了的域名。`.invalid` 是 RFC 2606 保留的顶级域，任何解析器都不会
    给出地址，因此必然落到 unreachable 一类 —— 无需真实桶即可验错误分类路径。
  */
  const unreachable = await createStorageBackend({
    ...BASE_INPUT,
    label: `${PROBE_PREFIX}unreachable`,
    endpoint: "https://air-data-probe.invalid",
    secretAccessKey: TEST_SECRET,
  });

  /** 第九节要拿该目标当一个私有读写的来源。为空表示创建失败，该节随之跳过。 */
  const privateTargetId = unreachable.ok ? unreachable.id : null;

  if (unreachable.ok) {
    const probed = await testStorageBackend(unreachable.id);

    check(
      "解析不了的地址落到 unreachable",
      probed.kind === "unreachable",
      `实际是 ${probed.kind}`,
    );
    check(
      "失败详情里不含密钥",
      probed.kind !== "ok" && !probed.detail.includes(TEST_SECRET),
    );
    check(
      "失败详情里不含 Access Key ID",
      probed.kind !== "ok" && !probed.detail.includes(BASE_INPUT.accessKeyId),
    );
  } else {
    check("建得出连通性测试用的目标", false, unreachable.message);
  }

  const notice = getStorageFallbackNotice();

  check("提示文案非空", notice.trim().length > 0);
  check("提示文案不含口语替换残留", !notice.includes("[已隐去]"));

  section("九、相册入库的来源校验");

  /*
    对应 docs/air-data.md 第 10.1 节 D8：界面上的过滤挡不住绕过选择的调用，入库动作
    必须自行校验来源对象落在私有读写目标或本地。

    不造真实图片文件也能验。来源判定排在转码之前，所以「被策略挡下」与「过了策略但读不到
    文件」在结果里给出两条不同的消息，按消息区分即可。
  */
  const galleryCollectionId = await firstCollectionId();

  if (galleryCollectionId === null || privateTargetId === null) {
    console.error("  缺少媒体分类或私有目标，跳过相册入库校验。");
  } else {
    const makeMedia = async (
      label: string,
      backendId: string | null,
    ): Promise<string> => {
      const [inserted] = await db
        .insert(media)
        .values({
          collectionId: galleryCollectionId,
          filename: `${PROBE_PREFIX}${label}.webp`,
          url: `/uploads/probe/${PROBE_PREFIX}${label}.webp`,
          backendId,
          mimeType: "image/webp",
          sizeBytes: 1024,
        })
        .returning({ id: media.id });

      return inserted.id;
    };

    /*
      本节一次只送一条媒体，所以结果里至多一条失败。返回 added 表示真的进了相册，
      而在本节里等同校验漏放。
    */
    const outcomeOf = async (mediaId: string): Promise<string> => {
      const result = await addPhotosFromMedia([mediaId]);

      if (!result.ok) return result.message;
      if (result.data.added > 0) return "added";

      return result.data.failed[0]?.message ?? "unknown";
    };

    /*
      来源判定给出的策略消息。两条放行用例后面还会在读文件时失败，而后续步骤给出的
      消息与来源无关，所以判据只能写「不等于来源消息」而不能写某一个固定值。

      放行用例实际停在入库函数末尾的兜底文案上 —— 探针造的目标指向一个不存在的桶，
      openObject 抛 unreachable，被兜底 catch 接住折成了通用措辞。该步骤与来源校验
      无关，因此不断言具体措辞。
    */
    const SECURITY_MESSAGE = "相册只接收私有读写目标与本机存储中的图片。";

    /*
      `id` 在第六节末已被改成公有读，第七节又把该目标停用。所以下面第一条同时验了两件事：
      访问形态为公有读即挡下，且停用状态不影响该判定。
    */
    const fromPublic = await outcomeOf(await makeMedia("public-source", id));
    const fromPrivate = await outcomeOf(
      await makeMedia("private-source", privateTargetId),
    );
    const fromLocal = await outcomeOf(await makeMedia("local-source", null));

    check(
      "公有读目标里的媒体被挡下",
      fromPublic === SECURITY_MESSAGE,
      fromPublic,
    );
    check(
      "私有读写目标里的媒体放行",
      fromPrivate !== SECURITY_MESSAGE,
      fromPrivate,
    );
    check("本地媒体放行", fromLocal !== SECURITY_MESSAGE, fromLocal);
  }

  await cleanup();

  const remaining = await db
    .select({ id: storageBackends.id })
    .from(storageBackends)
    .where(like(storageBackends.label, `${PROBE_PREFIX}%`));

  check("回收干净", remaining.length === 0, `残留 ${remaining.length} 行`);

  console.log(`\n通过 ${pass}，失败 ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
}

/*
  回收放在 finally 里。开发库是共用的，探针在中途抛错时留下一行以 probe-credentials-
  开头的目标是真实的污染 —— 首次运行本探针时就留下过一行。断言失败仍然要能看见失败
  本身，所以此处只负责回收，不改退出码。
*/
main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup().catch(() => undefined);
    process.exit(process.exitCode ?? 0);
  });
