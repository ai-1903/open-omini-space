/**
 * 上传落点候选清单的集成验证。
 *
 *   NODE_OPTIONS=--conditions=react-server \
 *     npx tsx scripts/probe-upload-targets.ts
 *
 * 与 probe-storage-targets.ts 的分工：后一份要一份真实凭据，验的是从目标表到读写
 * 路径的整条链；本探针不碰任何远端，只连开发库，验的是候选清单一层的形状与顺序，
 * 即上传前递给界面的数据。
 *
 * 不碰远端是有意的：候选的形状与桶通不通无关，而要求真实凭据才能运行，会让本判据
 * 在本地与流水线上都起不来，于是无人运行。
 *
 * 要证的四件事：
 *
 *   一、只列启用的目标，停用的不出现。
 *   二、启用的目标按 sortOrder 升序。
 *   三、本机存储固定排在最后，且 id 为 null。
 *   四、私有约束只保留 access 为 private 的项，本机恒在。
 *
 * 硬约束：只动本探针插入的行，结束时全部清掉。
 */
import "dotenv/config";

import { inArray } from "drizzle-orm";

import { invalidateTag } from "@/lib/cache/store";
import { STORAGE_TARGETS_TAG } from "@/lib/cache/tags";
import { db } from "@/lib/db";
import { storageBackends } from "@/lib/db/schema";
import { sealValue } from "@/lib/keyring";
import { listStorageTargetOptions } from "@/lib/services/storage-backends";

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

const insertedIds: string[] = [];

let seq = 0;

/** 插一行目标。桶与凭据均为占位值 —— 本探针不发请求。 */
async function insertTarget(options: {
  label: string;
  access: "private" | "public-read";
  enabled: boolean;
  sortOrder: number;
}): Promise<string> {
  seq += 1;

  const [row] = await db
    .insert(storageBackends)
    .values({
      label: options.label,
      endpoint: `https://probe-${seq}.example`,
      bucket: "probe-bucket",
      region: "auto",
      accessKeyId: "probe-key-id",
      secretAccessKey: await sealValue("data", "probe-secret"),
      pathPrefix: "probe",
      access: options.access,
      enabled: options.enabled,
      sortOrder: options.sortOrder,
    })
    .returning({ id: storageBackends.id });

  insertedIds.push(row.id);
  invalidateTag(STORAGE_TARGETS_TAG);

  return row.id;
}

async function main(): Promise<void> {
  const before = await db.select({ id: storageBackends.id }).from(storageBackends);

  section(`候选清单：目标表原有 ${before.length} 行`);

  /*
    三行，停用的一行刻意排在中间。只看行数或只看首项时，「停用的被滤掉」与「顺序
    本就如此」分不开，故把两种成因摆在同一次运行里。
  */
  const privateId = await insertTarget({
    label: "探针目标甲",
    access: "private",
    enabled: true,
    sortOrder: -30,
  });

  const disabledId = await insertTarget({
    label: "探针目标乙",
    access: "private",
    enabled: false,
    sortOrder: -20,
  });

  const publicId = await insertTarget({
    label: "探针目标丙",
    access: "public-read",
    enabled: true,
    sortOrder: -10,
  });

  const all = await listStorageTargetOptions();

  const mine = all.filter(
    (option) =>
      option.id !== null &&
      [privateId, disabledId, publicId].includes(option.id),
  );

  section("只列启用的目标");

  check("启用的私有目标在清单内", all.some((option) => option.id === privateId));
  check("启用的公有读目标在清单内", all.some((option) => option.id === publicId));
  check("停用的目标不在清单内", !all.some((option) => option.id === disabledId));
  check("插入的三行里只出现两项", mine.length === 2, String(mine.length));

  section("顺序");

  check(
    "启用的目标按 sortOrder 升序",
    mine[0]?.id === privateId && mine[1]?.id === publicId,
    mine.map((option) => option.label).join(" -> "),
  );

  section("本机存储");

  const last = all[all.length - 1];

  check("本机排在最后", last?.id === null, String(last?.id));
  check("本机的 label 为本机存储", last?.label === "本机存储", last?.label);
  check("本机的 host 为空串", last?.host === "", JSON.stringify(last?.host));
  check("本机只有一项", all.filter((option) => option.id === null).length === 1);

  section("私有约束");

  /*
    本段复刻 listUploadTargetsAction 内的过滤。动作本身带 requireEditor，造一个
    编辑者会话的代价大于所证之事 —— 过滤只有一行，而所依赖的形状正是上面给出的清单。
  */
  const privateOnly = all.filter((option) => option.access === "private");

  check("含启用的私有目标", privateOnly.some((option) => option.id === privateId));
  check("不含公有读目标", !privateOnly.some((option) => option.id === publicId));
  check("不含停用的目标", !privateOnly.some((option) => option.id === disabledId));
  check("本机仍在清单内", privateOnly.some((option) => option.id === null));
  check(
    "本机仍排在最后",
    privateOnly[privateOnly.length - 1]?.id === null,
  );

  section("字段形状");

  const sample = all.find((option) => option.id === privateId);

  check("带 label", typeof sample?.label === "string" && sample.label !== "");
  check("带 host", typeof sample?.host === "string" && sample.host !== "");
  check("带 access", sample?.access === "private", String(sample?.access));

  /*
    密钥不外泄。候选清单要递给浏览器，判据是对象上除四个字段外无别的键。
  */
  check(
    "只有四个字段",
    sample !== undefined &&
      Object.keys(sample).sort().join(",") === "access,host,id,label",
    sample === undefined ? "未取到" : Object.keys(sample).sort().join(","),
  );

  console.log(`\n原有 ${before.length} 行，插入 ${insertedIds.length} 行`);
}

async function cleanup(): Promise<void> {
  if (insertedIds.length === 0) return;

  await db
    .delete(storageBackends)
    .where(inArray(storageBackends.id, insertedIds));

  invalidateTag(STORAGE_TARGETS_TAG);
  console.error(`  已清理目标表插入的 ${insertedIds.length} 行`);
}

async function run(): Promise<void> {
  try {
    await main();
  } catch (error) {
    const detail =
      error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.error(`\n探针中断：${detail}`);
    failed += 1;
  } finally {
    await cleanup();
  }

  console.log(
    `\n${failed === 0 ? `全部通过（${pass} 项）` : `有 ${failed} 项失败，通过 ${pass} 项`}`,
  );
  process.exit(failed === 0 ? 0 : 1);
}

void run();
