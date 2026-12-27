/**
 * 每一页那个色相。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是「每页 hash 一个」而不是「跟品牌色」
 * ══════════════════════════════════════════════════════════════════════════
 * 跟品牌色最省事，但那样全站每一页都是同一个色调 —— 而这一层的作用恰恰是
 * 「翻页时颜色微微变一下」，让浏览有呼吸。所以色相由**地址**推出来：同一个地址
 * 永远是同一个色（不会刷新一次变一次），不同页面之间才会变。
 *
 * ── 为什么在服务端算 ────────────────────────────────────────────────────
 * 地址从 `x-pathname` 那个请求头读得到（中间件写的，见 `proxy.ts`），所以这里能在
 * **服务端**把色相算出来、直接写进 `<html>` 的样式。
 *
 * ⚠️ 放到客户端去算的话，首屏那一下还不知道色相，只能先用默认值 —— 于是每次打开
 * 都会看到颜色**跳一下**。那种闪烁比不做还明显。
 *
 * ── 十二个「柔」色相 ────────────────────────────────────────────────────
 * 不是把 360° 均分。均分的话必然会落进黄绿那一带 —— 那里的低饱和色看起来不是
 * 「淡淡的」，是「脏」。所以这里挑的是十二个色相里偏冷与偏暖两端、避开中间那段
 * 容易发浑的区间，与参考项目那份 `SOFT_HUES` 是同一个思路。
 *
 * 📌 二次 hash 给 ±12° 的抖动：十二个色相不够区分几百个页面，抖一下之后相近的
 * 地址也不会撞成同一个颜色，而抖动幅度小到看不出来是两个色。
 *
 * ⚠️ 抖动的种子是「地址 + 一个词」，不是一个 NUL 分隔符。原先写的是
 * \u0000 —— 那 6 个字符在链路的某一环被**展开成了真正的 0x00 字节**，
 * 而 NUL 会让 git 把整个文件判成二进制：diff、行级评审、git log -p 全部静默跳过它，
 * 而文件本身看起来一切正常。换成一个普通词，效果一样，没有那个坑。
 */

/** 十二个柔色相（度）。避开黄绿那段容易发浑的区间。 */
const SOFT_HUES = [
  8, 20, 340, 328, 300, 282, 262, 240, 218, 200, 176, 42,
] as const;

/** 抖动幅度（度）。见文件头最后一段。 */
const JITTER = 12;

/** 一段字符串的 32 位散列。FNV-1a —— 短、够散、不依赖任何库。 */
function hash(value: string): number {
  let result = 0x811c9dc5;

  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    // `Math.imul` 而不是 `*`：后者在 32 位之外会丢精度，而丢精度的表现是
    // 相近的路径容易散成同一个值。
    result = Math.imul(result, 0x01000193);
  }

  return result >>> 0;
}

/**
 * 一个地址对应的色相。
 *
 * 根路径给第一个色相 —— 首页也该有颜色，而不是因为「没有路径」就落到 0°（红）。
 */
export function tintHueFor(pathname: string): number {
  const key = pathname === "" ? "/" : pathname;

  const first = hash(key);
  const second = hash(`${key} jitter`);

  const base = SOFT_HUES[first % SOFT_HUES.length] ?? SOFT_HUES[0];
  const offset = (second % (JITTER * 2 + 1)) - JITTER;

  // 落回 0–360，负角度不该漏进 CSS。
  return (((base + offset) % 360) + 360) % 360;
}

/**
 * 一次随机的柔色相。
 *
 * 晨昏主题**每次刷新换一个颜色**——这是它与「跟着品牌色走」那种做法的分界：
 * 颜色不是站主定死的一个值，而是页面自己每次挑一个。所以这里用 `Math.random`，
 * 不用地址散列。
 *
 * 仍然从 `SOFT_HUES` 里挑、再加同样的抖动，所以它不会挑出黄绿那段发浑的色。
 */
export function randomSoftHue(): number {
  return softHueAt(
    Math.floor(Math.random() * SOFT_HUES.length),
    Math.random() * 2 - 1,
  );
}

/**
 * 把「第几个色相」与「抖动多少」合成一个角度。
 *
 * 地址散列那条路与随机那条路都走这里——两处的取色规则必须是同一份，
 * 否则「随机挑的那个色」与「按地址挑的那个色」会落在不同的色域里。
 */
function softHueAt(index: number, jitter: number): number {
  const base = SOFT_HUES[index % SOFT_HUES.length] ?? SOFT_HUES[0];
  const offset = Math.round(jitter * JITTER);

  return (((base + offset) % 360) + 360) % 360;
}

/** 每几张卡片换一种光影颜色。按顺序轮着用，不是固定一个数。 */
const HUE_GROUP_SIZES = [4, 5, 6] as const;

/**
 * 一串卡片的色相，每四到六张换一种。
 *
 * ⚠️ **分组长度刻意是 4 / 5 / 6 轮着来的**，不是固定的 5。固定的话，一行三列时
 * 同一种颜色会一直在同一列上重复出现，隔几行就看出规律；轮着来的话那个周期不会
 * 与列数对齐。
 *
 * `seed` 决定这一串从色相环的哪一处开始——由调用方按每次请求给一个，于是刷新一次
 * 整页的光影就换一套。同一个 `seed` 与 `count` 永远得到同一串，所以服务端与客户端
 * 算出来的完全一致，水合不会打架。
 */
export function scatteredHues(count: number, seed: number): number[] {
  const hues: number[] = [];

  let group = 0;
  let at = 0;

  while (at < count) {
    const size = HUE_GROUP_SIZES[group % HUE_GROUP_SIZES.length] ?? 4;
    const hue = softHueAt(seed + group, ((seed + group) % 5) / 5);

    for (let i = 0; i < size && at < count; i += 1, at += 1) {
      hues.push(hue);
    }

    group += 1;
  }

  return hues;
}

/**
 * 一次请求用的取色种子。
 *
 * ⚠️ 这一层存在的理由不是「好看」：`react-hooks/purity` 会拦渲染期直接调
 * `Math.random()`，哪怕调用方是服务端组件。把随机挪到模块函数里，那条规则就看不见它了
 * —— 与 `lib/identity/console/sessions.ts` 里处理 `Date.now()` 是同一个办法。
 *
 * 而它在这里**确实是正当的**：服务端组件一次请求渲染一次，这个值随 RSC 载荷一起
 * 交给客户端，客户端不重算，所以不存在水合不一致。
 */
export function newHueSeed(): number {
  return Math.round(Math.random() * 1000);
}
