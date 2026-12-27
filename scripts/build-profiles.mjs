/**
 * 构建档案注册表。
 *
 * 档案指一份构建期输入。档位（edition）是运行期的授权概念，由激活服务器下发；
 * 某个档位要打成什么样的产物，只在本文件写一次。新增一档（团队版、工作室版等）
 * 在此加一行，两个打包脚本与自检脚本随之生效。
 *
 * 为什么需要一份注册表：
 *
 *   AI 模块开关此前散在三处 —— Dockerfile 的 ARG、next.config.ts 的默认规则、
 *   打包脚本手工拼的 --build-arg。两个打包脚本都只传 APP_CHANNEL，于是稳定通道
 *   打出来的教育、高级、特别版一律不含 AI 模块，而打包过程不报错：产物与正式版
 *   内容相同，只在授权档位上不同。档位与模块开关的对应关系写在一处，才谈得上核对。
 *
 * 字段判据：
 *
 *   label      中文名。报错与文档引用同一份，避免两处各写一份译名。
 *   aiModule   该档位的产物是否携带 AI 模块。取值在 next build 时焊进产物，
 *              打包之后改不了，只能重新构建。
 *   reserved   预留档位。可被识别，打包时拒绝，用于提前占位。
 *
 * 本文件是纯数据与纯函数：不读文件、不读环境、不启动进程。两个打包脚本与
 * scripts/check-build-profiles.mjs 共用同一份判据，故此处不打印、不退出。
 */

export const BUILD_PROFILES = {
  // 发行版的四个档位，与打包界面的档位枚举一致。
  release: { label: "正式版", aiModule: false, reserved: false },
  // 内测版自身即档位。内测通道默认携带 AI 模块，档位侧取同一取值，免得换通道时
  // 开关跟着漂。
  beta: { label: "内部测试版", aiModule: true, reserved: false },
  advanced: { label: "高级版", aiModule: true, reserved: false },
  education: { label: "教育版", aiModule: false, reserved: false },
  special: { label: "特别版", aiModule: true, reserved: false },
  // 预留给多规格产物。启用时把 reserved 改为 false，其余不必改动。
  team: { label: "团队版", aiModule: true, reserved: true },
  studio: { label: "工作室版", aiModule: true, reserved: true },
};

/** 全部档位，顺序即注册表顺序。 */
export const EDITION_NAMES = Object.keys(BUILD_PROFILES);

/** 当前可打包的档位。 */
export const AVAILABLE_EDITIONS = EDITION_NAMES.filter((name) => !BUILD_PROFILES[name].reserved);

/** 预留档位。 */
export const RESERVED_EDITIONS = EDITION_NAMES.filter((name) => BUILD_PROFILES[name].reserved);

export function isEdition(name) {
  return Object.hasOwn(BUILD_PROFILES, name);
}

/** 档位对应的档案，认不出时返回 null。 */
export function profileOf(name) {
  return isEdition(name) ? BUILD_PROFILES[name] : null;
}

/** 「正式版 release」形式。报错文案统一引用此处。 */
export function describeEdition(name) {
  const profile = profileOf(name);

  return profile === null ? name : `${profile.label} ${name}`;
}

/**
 * 模块开关到 docker 构建参数的映射。两个打包脚本都从本文件取，不再各拼一份。
 *
 * 取值固定写成 0 与 1，不写空串：Dockerfile 的 builder 层把空串当未指定处理，
 * 于是内测通道会退回「携带」，正式通道会退回「剔除」。显式给值之后，产物内容
 * 只由档位决定，与通道的默认规则无关。
 */
export function aiModuleBuildArg(aiModule) {
  return `AI_MODULE=${aiModule ? 1 : 0}`;
}

/** 逗号分隔的档位串切成名字数组。空段丢弃。 */
export function parseEditionList(raw) {
  if (typeof raw !== "string") return [];

  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

/** 按模块开关分组，保持注册表顺序。 */
export function groupByAiModule(editions) {
  const groups = new Map();

  for (const name of editions) {
    const profile = profileOf(name);

    if (profile === null) continue;

    const key = profile.aiModule;

    if (!groups.has(key)) groups.set(key, []);

    groups.get(key).push(name);
  }

  return [...groups.entries()].map(([aiModule, names]) => ({ aiModule, editions: names }));
}

/**
 * 把一组档位解析成一份档案。
 *
 * 返回 { ok: true, editions, aiModule, buildArg } 或
 *      { ok: false, reason, message }。
 *
 * 冲突判据：模块开关在 next build 时焊进产物，一个包只能携带一份取值。把分属两份
 * 档案的档位写进同一个包，等于对其中一组作了不成立的承诺 —— 例如教育与正式版同包，
 * 正式版站点会拿到 AI 模块，教育版站点若按同包投放则缺该能力。故拒绝，
 * 并列明分两次打包的命令。判据写在注册表里，脚本只负责转述。
 */
export function resolveEditions(rawEditions) {
  const editions = [...new Set(rawEditions)];

  if (editions.length === 0) {
    return { ok: false, reason: "empty", message: "未指定任何档位。" };
  }

  const unknown = editions.filter((name) => !isEdition(name));

  if (unknown.length > 0) {
    return {
      ok: false,
      reason: "unknown",
      message:
        `不认识的档位：${unknown.join("、")}。` +
        `可用的是 ${AVAILABLE_EDITIONS.join(" / ")}；` +
        `预留未启用的是 ${RESERVED_EDITIONS.join(" / ")}。`,
    };
  }

  const reserved = editions.filter((name) => BUILD_PROFILES[name].reserved);

  if (reserved.length > 0) {
    return {
      ok: false,
      reason: "reserved",
      message:
        `${reserved.map(describeEdition).join("、")} 是预留档位，当前未启用。` +
        "启用时把 scripts/build-profiles.mjs 里对应一行的 reserved 改为 false，其余不必改动。",
    };
  }

  const groups = groupByAiModule(editions);

  if (groups.length > 1) {
    const described = groups
      .map((group) => `${aiModuleBuildArg(group.aiModule)}（${group.editions.map(describeEdition).join("、")}）`)
      .join("；");
    const commands = groups.map((group) => `--editions ${group.editions.join(",")}`).join(" 与 ");

    return {
      ok: false,
      reason: "conflict",
      message:
        `所选档位分属两份构建档案：${described}。` +
        "模块开关在 next build 时焊进产物，一个包只能携带一份取值；" +
        "把两组档位写进同一个包，等于对其中一组作了不成立的承诺。" +
        `请分两次打包：${commands}。`,
    };
  }

  const aiModule = groups[0].aiModule;

  return { ok: true, editions, aiModule, buildArg: aiModuleBuildArg(aiModule) };
}
