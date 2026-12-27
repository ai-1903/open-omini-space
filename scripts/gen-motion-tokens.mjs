/*
 * 弹簧参数转 CSS linear() 缓动曲线。
 *
 * 为什么需要这个脚本。本站没有动画库（见 src/styles/motion.css 开头那段），所有动效
 * 都必须落在纯 CSS 上。而 CSS 里没有「弹簧」这种时间函数，只有 cubic-bezier() 与
 * linear()。前者只能给出单调的加减速，表达不了回弹，因为三次贝塞尔在同一个 x 上只能
 * 有一个 y。后者是一串「在百分之几的时刻、进度是多少」的停靠点，可以画出任意形状，
 * 也就包括回弹。
 *
 * 所以做法是：在这里解一个阻尼谐振子，把它的位移曲线采样成 linear() 的停靠点，输出到
 * src/styles/motion.css。这样弹簧是可调的，改一个数字重跑即可，而不是手工凑一串看起来
 * 差不多的百分比。
 *
 * 跑法：
 *
 *     node scripts/gen-motion-tokens.mjs
 *
 * 生成的那一段在 motion.css 里标了「由本脚本生成，不要手改」。改弹簧参数请改本文件
 * 下面的 SPRINGS，然后重跑，把输出整段贴回去。
 */

/*
 * 阻尼谐振子的位移。
 *
 * 单位质量（m = 1）下的标准解，起点静止、终点为 1：
 *
 *     w0 = sqrt(k/m)           固有频率
 *     z  = c / (2*sqrt(k*m))   阻尼比：小于 1 是欠阻尼（有回弹），等于 1 临界，大于 1 过阻尼
 *     wd = w0*sqrt(1-z*z)      阻尼后的实际频率
 *
 *     x(t) = 1 - e^(-z*w0*t) * [ cos(wd*t) + (z*w0/wd) * sin(wd*t) ]
 *
 * 它从 x(0)=0 出发、单调逼近 1，z 小于 1 时会冲过 1 再兜回来，那就是回弹。
 */
function springAt(t, stiffness, damping) {
  const w0 = Math.sqrt(stiffness);
  const zeta = damping / (2 * Math.sqrt(stiffness));

  if (zeta >= 1) {
    // 过阻尼与临界阻尼：不回弹，用两个实根的解析解。
    const r = Math.sqrt(zeta * zeta - 1);
    const a = -zeta * w0 + w0 * r;
    const b = -zeta * w0 - w0 * r;
    const c1 = (-1 / (a - b)) * b;
    const c2 = (1 / (a - b)) * a;
    return 1 + c1 * Math.exp(a * t) + c2 * Math.exp(b * t);
  }

  const wd = w0 * Math.sqrt(1 - zeta * zeta);
  return (
    1 -
    Math.exp(-zeta * w0 * t) *
      (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t))
  );
}

const EPS = 0.001;

/**
 * 这条曲线跑完要多久，返回秒（不是毫秒。物理量都按秒算，只在打印时换算）。
 *
 * 不能取固定值：400/35 与 300/20 的收尾时间差着一倍，截断会让回弹被切掉、拉长会让尾巴
 * 上一大段几乎不动的停靠点白占体积。
 */
function settleSeconds(stiffness, damping) {
  const w0 = Math.sqrt(stiffness);
  const zeta = damping / (2 * Math.sqrt(stiffness));
  /*
   * 包络线 e^(-z*w0*t) 缩到 EPS 量级时，曲线一定已经进带。这是个上界，不是答案：真正
   * 「最后一次离开正负 EPS 带」的时刻比它早。所以拿它当扫描上界，扫一遍取真实值。
   *
   * 早先版本在这里直接返回包络界、还再加一整个周期当余量（z 约 0.88 时会加到 1.04 秒，
   * 是真实值的 2.6 倍）。后果不是曲线错，而是曲线被摊平：前 40% 该走完的行程挤进 40%
   * 的区间里，整条曲线看上去像条急降的直线。
   */
  const bound = -Math.log(EPS) / (zeta * w0);
  let last = 0;
  const steps = 2000;
  for (let i = 0; i <= steps; i++) {
    const t = (bound * 1.2 * i) / steps;
    if (Math.abs(springAt(t, stiffness, damping) - 1) > EPS) last = t;
  }
  return last;
}

/*
 * 采样成停靠点。
 *
 * 先密集采样，再做一遍「能省就省」的抽稀：维护一个「上一个保留点」当锚，往后试每个点
 * 当候选端点，检查锚与候选之间的所有点相对这条直线的偏差。一旦最坏偏差超过 TOL，就把
 * 候选的前一个点留成新锚。
 *
 * 为什么不按弧长或曲率放点：抽稀这一步其实就等价于「在动得快的地方留密、动得慢的地方
 * 留疏」，而且是按误差而不是按经验公式决定的，不用拍脑袋定密度函数。
 *
 * TOL 取 0.002：linear() 的停靠点本身就要写成百分比与小数，再细的误差在分辨率上没有
 * 意义，只会让产物变长。
 */
const TOL = 0.002;

function sampleStops(stiffness, damping) {
  const totalSeconds = settleSeconds(stiffness, damping);
  const dense = [];
  const N = 400;
  for (let i = 0; i <= N; i++) {
    const p = i / N;
    dense.push([p, springAt(p * totalSeconds, stiffness, damping)]);
  }
  // 终点必须正好落在 1：解本身是渐近的，数值上留着一丝误差。
  dense[dense.length - 1][1] = 1;

  /*
   * 抽稀。这里容易写错，而且错了不报错、只是曲线悄悄变平：早先版本比的是相邻两点的
   * 一阶差分（|v[i+1] - v[i]|），而不是「相对整段直线的偏差」。光滑曲线上相邻差分必然
   * 很小，于是每一个点都被判成可省，三条弹簧全都塌成一个 3 点的折线。判据要盯着
   * 「删掉它，这一段会偏多少」，不是「它跟前一个差多少」。
   */
  const kept = [dense[0]];
  let anchor = 0;
  for (let j = anchor + 1; j < dense.length; j++) {
    let worst = 0;
    for (let k = anchor + 1; k < j; k++) {
      const ratio =
        (dense[k][0] - dense[anchor][0]) / (dense[j][0] - dense[anchor][0]);
      const linear =
        dense[anchor][1] + (dense[j][1] - dense[anchor][1]) * ratio;
      worst = Math.max(worst, Math.abs(linear - dense[k][1]));
    }
    if (worst > TOL) {
      kept.push(dense[j - 1]);
      anchor = j - 1;
    }
  }
  if (kept[kept.length - 1] !== dense[dense.length - 1]) {
    kept.push(dense[dense.length - 1]);
  }
  return { stops: kept, totalSeconds };
}

const round = (n, digits = 4) => Number(n.toFixed(digits));

function format(stops) {
  const parts = stops.map(([p, v], i) => {
    if (i === 0) return String(round(v));
    if (i === stops.length - 1) return "1";
    return `${round(v)} ${round(p * 100, 1)}%`;
  });
  return `linear(\n        ${parts.join(",\n        ")}\n    )`;
}

/*
 * 三档弹簧。
 *
 * 参数不是随手挑的：
 *
 *   spring         400/35，z 约 0.88。与参考项目 Yohaku 烘焙的那条一致（它的注释写着
 *                  stiffness:400, damping:35），这样两站的弹性手感可以直接对照。
 *                  冲过终点约 0.3% 再兜回，克制，适合正文与卡片这类出现频率高的入场。
 *
 *   spring-snappy  520/42，z 约 0.92。回弹更小、收得更快，用于「用户已经知道会发生
 *                  什么」的反馈（下拉、开关、面板展开）。
 *
 *   spring-bouncy  300/20，z 约 0.58。冲过约 11%，明显有弹性。只给确实需要强调的地方
 *                  （例如空状态、成功提示），大面积用会显得廉价。
 */
const SPRINGS = [
  {
    name: "spring",
    stiffness: 400,
    damping: 35,
    note: "通用入场：克制的一点回弹",
  },
  {
    name: "spring-snappy",
    stiffness: 520,
    damping: 42,
    note: "即时反馈：回弹更小、收得更快",
  },
  {
    name: "spring-bouncy",
    stiffness: 300,
    damping: 20,
    note: "强调：有明显弹性，只给少数需要吸引注意的地方",
  },
];

/*
 * 输出两段，分别贴进 src/styles/motion.css 的两个位置。
 *
 *   一、曲线进 @theme。只有 --ease-* 是 Tailwind 的命名空间，放进去才生成 ease-* 工具类。
 *   二、时长进 :root。--duration-* 不是命名空间（duration-* 工具类只认裸数字），放
 *       @theme 里不会生成任何工具类，只会白白多一层间接。
 *
 * 时长与曲线同源生成是有意的：一条弹簧曲线配错时长（短了切掉回弹、长了尾段白等）不会
 * 报错，只是看起来有点怪。写在一处就没法各改各的。
 */
const results = SPRINGS.map((s) => ({
  ...s,
  ...sampleStops(s.stiffness, s.damping),
}));

console.log("/* ===== 第一段：贴进 @theme ===== */");
console.log("");
for (const { name, stiffness, damping, note, stops } of results) {
  console.log(
    `    /* ${note}（stiffness:${stiffness} damping:${damping}，` +
      `自然收尾 ${Math.round(settleSeconds(stiffness, damping) * 1000)}ms，` +
      `${stops.length} 个停靠点） */`,
  );
  console.log(`    --ease-${name}: ${format(stops)};`);
  console.log("");
}
console.log("/* ===== 第二段：贴进 :root，时长 ===== */");
console.log("");
for (const { name, totalSeconds } of results) {
  console.log(`    --duration-${name}: ${Math.round(totalSeconds * 1000)}ms;`);
}
