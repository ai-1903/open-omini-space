/**
 * 降级链决策与 IP 网段推导的断言表。
 *
 *   pnpm exec tsx scripts/probe-security-challenge.ts
 *
 * 纯逻辑，不碰数据库、不发网络请求 —— 所以它可以频繁跑。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个文件里最重要的那条断言
 * ══════════════════════════════════════════════════════════════════════════
 * 「**用户验证失败时绝不降级**」。它是一条否定性的规则：规定某些情况下什么都不该发生，
 * 而这类规则用真网络几乎测不出来（你得先让某个真提供方拒绝一次）。但它是整套东西里
 * 唯一一处「写反了就会被利用」的地方：
 *
 *   若「没通过」也触发降级，攻击者只要反复提交失败的验证，就能把整条链走完，
 *   最后停在**最好破的那一家**上 —— 他不需要破解任何东西。
 *
 * 所以下面有一整段模拟攻击者的用例：让他连失败 50 次，断言决策**一次都没换过**。
 */

import {
  CHALLENGE_PROVIDER_FIELD,
  decideChallenge,
  directiveFor,
  isVerificationRequired,
  nextProvider,
  toClientChallenge,
  type VerificationNeed,
  type VerifyOutcome,
} from "../src/lib/security/challenge";
import {
  clientIpFromForwarded,
  ipBucketFromHeaders,
  ipBucketOf,
} from "../src/lib/security/ip";
import type { ProviderId } from "../src/lib/security/providers";
import { challengeFailure, CHALLENGE_MESSAGES } from "../src/lib/errors";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let pass = 0;
let fail = 0;

function check(label: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);

  if (a === e) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}\n          期望 ${e}\n          实际 ${a}`);
  }
}

function ok(label: string, condition: boolean): void {
  check(label, condition, true);
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

const ALL: ProviderId[] = ["turnstile", "recaptcha", "geetest"];
const PASSED: VerifyOutcome = { status: "passed" };
const REJECTED: VerifyOutcome = { status: "rejected", reason: "答错了" };
const DOWN: VerifyOutcome = { status: "unavailable", reason: "连不上" };

/* -------------------------------------------------------------------------- */
/* 用例                                                                        */
/* -------------------------------------------------------------------------- */

function main(): void {
  /* ---------------------------------------------------------------- */
  section("IP：从转发头里取第一跳");

  check("取第一跳", clientIpFromForwarded("1.2.3.4, 5.6.7.8"), "1.2.3.4");
  check("带空格", clientIpFromForwarded("  1.2.3.4 ,5.6.7.8"), "1.2.3.4");
  check("只有一跳", clientIpFromForwarded("1.2.3.4"), "1.2.3.4");
  check("没有头", clientIpFromForwarded(null), null);
  check("空串", clientIpFromForwarded(""), null);
  check("只有空白", clientIpFromForwarded("   "), null);

  /* ---------------------------------------------------------------- */
  section("IP：v4 收敛到 /24");

  check("普通地址", ipBucketOf("203.0.113.47"), "203.0.113.0/24");
  check("同一网段的不同主机落在一起", ipBucketOf("203.0.113.99"), "203.0.113.0/24");
  check("不同网段分开", ipBucketOf("203.0.114.1"), "203.0.114.0/24");
  check("带端口", ipBucketOf("203.0.113.47:8080"), "203.0.113.0/24");
  check("已经是网络地址", ipBucketOf("203.0.113.0"), "203.0.113.0/24");

  check("空值", ipBucketOf(null), null);
  check("不是地址", ipBucketOf("not-an-ip"), null);
  check("八位组越界", ipBucketOf("999.1.1.1"), null);
  check("八位组越界的第二段", ipBucketOf("1.2.3.999"), null);
  check("少一段", ipBucketOf("1.2.3"), null);

  /* ---------------------------------------------------------------- */
  section("IP：v6 收敛到 /48");

  check("完整写法", ipBucketOf("2001:db8:1:2:3:4:5:6"), "2001:db8:1::/48");
  check("压缩写法", ipBucketOf("2001:db8:1:2::1"), "2001:db8:1::/48");
  check("落在同一个 /48", ipBucketOf("2001:db8:1:ffff::abcd"), "2001:db8:1::/48");
  check("带方括号与端口", ipBucketOf("[2001:db8:1:2::1]:443"), "2001:db8:1::/48");
  check("环回", ipBucketOf("::1"), "0:0:0::/48");
  check("v4-mapped", ipBucketOf("::ffff:203.0.113.47"), "203.0.113.0/24");

  /*
    ══════════════════════════════════════════════════════════════════════
      这一条守的是「把 v6 当成 v4 带端口」那个错误
    ══════════════════════════════════════════════════════════════════════
    `1.2.3.4:8080` 与 `2001:db8::1` 里都有冒号，但前者是「地址:端口」、后者是地址本身。
    一个只按「含冒号就切掉后一半」写的实现会把压缩 v6 截断成 `2001`，然后拿它去当网段
    —— 那是静默的，而且会让**所有** v6 访客共用一个主体。
  */
  check(
    "压缩 v6 不会被当成「地址:端口」截断",
    ipBucketOf("2001:db8:1:2::1") !== "2001::/48",
    true,
  );

  /* ---------------------------------------------------------------- */
  section("IP：头的回退顺序");

  check(
    "优先 x-forwarded-for",
    ipBucketFromHeaders("203.0.113.5, 10.0.0.1", "198.51.100.7"),
    "203.0.113.0/24",
  );
  check(
    "没有 forwarded 时退回 x-real-ip",
    ipBucketFromHeaders(null, "198.51.100.7"),
    "198.51.100.0/24",
  );
  check(
    "forwarded 认不出时也退回",
    ipBucketFromHeaders("garbage", "198.51.100.7"),
    "198.51.100.0/24",
  );
  check("两个都没有", ipBucketFromHeaders(null, null), null);

  /* ---------------------------------------------------------------- */
  section("队列：nextProvider");

  check("空队列", nextProvider([], null), null);
  check("从头开始", nextProvider(ALL, null), "turnstile");
  check("往后一个", nextProvider(ALL, "turnstile"), "recaptcha");
  check("再往后一个", nextProvider(ALL, "recaptcha"), "geetest");
  check("走到头", nextProvider(ALL, "geetest"), null);
  check("只有一个时从头", nextProvider(["geetest"], null), "geetest");
  check("只有一个时就走完了", nextProvider(["geetest"], "geetest"), null);
  check("队列里靠后的那个", nextProvider(ALL, "recaptcha"), "geetest");
  check(
    "不在队列里时回到队首（配置变了，客户端手里还是旧的）",
    nextProvider(["turnstile", "geetest"], "recaptcha"),
    "turnstile",
  );

  /* ---------------------------------------------------------------- */
  section("决策：基本情况");

  check("队列为空 → 不可用", decideChallenge({ queue: [], submitted: null, outcome: null }), {
    action: "unavailable",
  });
  check(
    "没拿到 token → 回到队首把控件挂出来",
    decideChallenge({ queue: ALL, submitted: null, outcome: null }),
    { action: "switch", provider: "turnstile" },
  );
  check(
    "没拿到 token（自称用的是第二家）→ 仍然回到队首",
    decideChallenge({ queue: ALL, submitted: "recaptcha", outcome: null }),
    { action: "switch", provider: "turnstile" },
  );
  check(
    "通过 → 放行",
    decideChallenge({ queue: ALL, submitted: "turnstile", outcome: PASSED }),
    { action: "pass" },
  );

  /* ---------------------------------------------------------------- */
  section("决策：不可用 → 换下一家");

  check(
    "首选不可用 → 换第二家",
    decideChallenge({ queue: ALL, submitted: "turnstile", outcome: DOWN }),
    { action: "switch", provider: "recaptcha" },
  );
  check(
    "第二家也不可用 → 换第三家",
    decideChallenge({ queue: ALL, submitted: "recaptcha", outcome: DOWN }),
    { action: "switch", provider: "geetest" },
  );
  check(
    "全不可用 → 不可用",
    decideChallenge({ queue: ALL, submitted: "geetest", outcome: DOWN }),
    { action: "unavailable" },
  );
  check(
    "只剩一家且它不可用 → 不可用",
    decideChallenge({ queue: ["turnstile"], submitted: "turnstile", outcome: DOWN }),
    { action: "unavailable" },
  );
  check(
    "队列里只剩一家、而客户端自称用的是已删掉的那家 → 从头再来",
    decideChallenge({
      queue: ["turnstile"],
      submitted: "recaptcha",
      outcome: DOWN,
    }),
    { action: "switch", provider: "turnstile" },
  );

  /* ---------------------------------------------------------------- */
  section("决策：⚠️ 没通过绝不降级");

  check(
    "首选拒绝 → 原地重试",
    decideChallenge({ queue: ALL, submitted: "turnstile", outcome: REJECTED }),
    { action: "retry" },
  );
  check(
    "第二家拒绝 → 原地重试",
    decideChallenge({ queue: ALL, submitted: "recaptcha", outcome: REJECTED }),
    { action: "retry" },
  );

  /*
    ══════════════════════════════════════════════════════════════════════
      模拟攻击者：连失败 50 次
    ══════════════════════════════════════════════════════════════════════
    他每次都提交失败的验证，希望能被挪到一个更好破的提供方上去。断言：**一次都没换过**。
    只要这里出现了任何一个 `switch`，整套降级链就变成了「谁都能自选验证方式」。
  */
  let switches = 0;
  let current: ProviderId | null = "turnstile";

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const decision = decideChallenge({
      queue: ALL,
      submitted: current,
      outcome: REJECTED,
    });

    if (decision.action === "switch") {
      switches += 1;
      current = decision.provider;
    }
  }

  check("连失败 50 次，一次都没被换到别家", switches, 0);
  check("始终停在原来那一家", current, "turnstile");

  /*
    反过来：把他的失败换成「不可用」，就该正常降级了。这一条与上一条成对 —— 它证明
    上一条的 0 不是因为「降级根本不会发生」，而是因为**拒绝这一支不降级**。
  */
  let advanced = 0;
  let walking: ProviderId | null = "turnstile";

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const decision = decideChallenge({
      queue: ALL,
      submitted: walking,
      outcome: DOWN,
    });
    if (decision.action === "switch") {
      advanced += 1;
      walking = decision.provider;
    } else {
      break;
    }
  }

  check("而「不可用」确实会降级（不是降级根本不发生）", advanced, 2);
  check("走完三家后停下", walking, "geetest");

  /* ---------------------------------------------------------------- */
  section("⚠️ 要不要验证：一个提供方都没配时必须放行");

  /** 一个「所有开关都打开」的底稿，各用例按需覆盖。 */
  const need = (over: Partial<VerificationNeed> = {}): VerificationNeed => ({
    captchaEnabled: true,
    featureEnabled: true,
    providerCount: 3,
    riskEnabled: false,
    score: null,
    threshold: 200,
    ...over,
  });

  /*
    ══════════════════════════════════════════════════════════════════════
      这一条防的是一次**站点级锁死**
    ══════════════════════════════════════════════════════════════════════
    站主把风险评估打开、却没配任何提供方（或者配了但密钥没填），此时若照常「要求验证」：
    前台会把控件挂出来，但那个控件渲染不出来（没有 sitekey），于是**所有分数偏低的人
    提交不了任何东西，而且做什么都无法通过**。评论、注册、登录一起死。

    而「要求一个做不到的动作」本来就不成立。
  */
  check(
    "一个提供方都没配（哪怕总开关与功能开关都开着）→ 不要求验证",
    isVerificationRequired(need({ providerCount: 0 })),
    false,
  );
  check(
    "一个提供方都没配 + 分数极低 → 仍然不要求验证（否则站点锁死）",
    isVerificationRequired(
      need({ providerCount: 0, riskEnabled: true, score: 0 }),
    ),
    false,
  );

  section("要不要验证：站主点名那一条");

  check("总开关开 + 功能开关开 → 要求", isVerificationRequired(need()), true);
  check(
    "总开关开但功能开关关 → 不要求",
    isVerificationRequired(need({ featureEnabled: false })),
    false,
  );
  check(
    "功能开关开但总开关关 → 不要求（总开关是真的总开关）",
    isVerificationRequired(need({ captchaEnabled: false })),
    false,
  );

  section("要不要验证：风险那一条，且它与上一条独立");

  check(
    "分数低于阈值 → 要求",
    isVerificationRequired(
      need({ featureEnabled: false, riskEnabled: true, score: 150 }),
    ),
    true,
  );
  check(
    "分数等于阈值 → 不要求（判据是严格小于）",
    isVerificationRequired(
      need({ featureEnabled: false, riskEnabled: true, score: 200 }),
    ),
    false,
  );
  check(
    "分数高于阈值 → 不要求",
    isVerificationRequired(
      need({ featureEnabled: false, riskEnabled: true, score: 299 }),
    ),
    false,
  );
  check(
    "评分关着时，低分不算数",
    isVerificationRequired(
      need({ featureEnabled: false, riskEnabled: false, score: 0 }),
    ),
    false,
  );
  check(
    "没算分数（null）不算数 —— 不能把「不知道」当成「可疑」",
    isVerificationRequired(
      need({ featureEnabled: false, riskEnabled: true, score: null }),
    ),
    false,
  );

  /*
    上一条「分数低于阈值 → 要求」是在 `featureEnabled: false` 之下通过的，那正是这里要
    的证明：**第二条不依赖第一条**。站主把四个入口的开关全关掉，评分仍然能靠阈值把已知
    的坏人挡在门外。
  */
  ok(
    "风险那一条确实独立于「站主点名」那一条",
    isVerificationRequired(
      need({ captchaEnabled: true, featureEnabled: false, riskEnabled: true, score: 1 }),
    ) === true,
  );

  /* ---------------------------------------------------------------- */
  section("指令：把决策翻成给前台的东西");

  const siteKeyOf = (provider: ProviderId) => `key-${provider}`;

  check(
    "通过时没有指令可发",
    directiveFor({ action: "pass" }, siteKeyOf),
    null,
  );
  check("重试", directiveFor({ action: "retry" }, siteKeyOf), {
    action: "retry",
  });
  check("不可用", directiveFor({ action: "unavailable" }, siteKeyOf), {
    action: "unavailable",
  });
  check(
    "换一家会带上 widget 与 siteKey",
    directiveFor({ action: "switch", provider: "geetest" }, siteKeyOf),
    {
      action: "switch",
      challenge: {
        provider: "geetest",
        widget: "geetest",
        siteKey: "key-geetest",
        silent: false,
      },
    },
  );

  check(
    "认不出的提供方给出空 widget（前台据此显示兜底，而不是崩掉）",
    toClientChallenge("no-such" as ProviderId, "k"),
    { provider: "no-such", widget: "", siteKey: "k", silent: false },
  );

  /* ---------------------------------------------------------------- */
  section("静默验证：站主的「优先使用静默验证」现在真的会生效");

  /*
    这一节是 2026-09-11 补的。在那之前 `ClientChallenge` 里**没有** `silent` 这个字段
    —— 站主在后台勾了它，`toClientChallenge` 也不知道该往控件传什么，Turnstile 的
    `appearance: "interaction-only"` 从来没被传过。那正是这个项目一贯反对的失败：
    一个看起来在工作、实际什么都没做的开关。

    所以这里钉三件事：默认是 false、支持的能打开、不支持的在目录里就被挡住。
  */
  check(
    "不传时默认不是静默的",
    toClientChallenge("turnstile", "k").silent,
    false,
  );
  check(
    "Turnstile 支持静默，勾了就生效",
    toClientChallenge("turnstile", "k", true).silent,
    true,
  );
  check(
    "极验在目录里 supportsSilent: false —— 勾了也不生效",
    toClientChallenge("geetest", "k", true).silent,
    false,
  );
  check(
    "reCAPTCHA 同理（v2 的无感是另一种 sitekey 类型）",
    toClientChallenge("recaptcha", "k", true).silent,
    false,
  );
  check(
    "switch 指令也把静默带过去，而不是只带首屏那一次",
    directiveFor({ action: "switch", provider: "turnstile" }, siteKeyOf, true),
    {
      action: "switch",
      challenge: { provider: "turnstile", widget: "turnstile", siteKey: "key-turnstile", silent: true },
    },
  );

  /*
    客户端字段名钉在这里。

    它改了会**静默地**让所有已经渲染出去的页面失效：那些页面里的隐藏 input 还是旧名字，
    服务端读不到 → 一律当成「没提交 token」→ 所有人被要求重新验证一次。没有报错，
    只是每个人都要多点一遍。
  */
  check("客户端自称提供方的字段名", CHALLENGE_PROVIDER_FIELD, "challengeProvider");

  /* ---------------------------------------------------------------- */
  section("错误形状");

  const required = challengeFailure("CHALLENGE_REQUIRED", {
    action: "switch",
    challenge: { provider: "turnstile", widget: "turnstile", siteKey: "k", silent: false },
  });

  check("失败形状", required.ok, false);
  check("带上了错误码", required.code, "CHALLENGE_REQUIRED");
  check("带上了文案", required.message, CHALLENGE_MESSAGES.CHALLENGE_REQUIRED);
  check("带上了指令", required.challenge?.action, "switch");

  const failed = challengeFailure("CHALLENGE_FAILED");
  check("重试那一种不带指令", failed.challenge, undefined);
  check("四种文案都在", Object.keys(CHALLENGE_MESSAGES).sort(), [
    "CHALLENGE_FAILED",
    "CHALLENGE_REQUIRED",
    "CHALLENGE_UNAVAILABLE",
    "RATE_LIMITED",
  ]);

  ok(
    "四种文案互不相同",
    new Set(Object.values(CHALLENGE_MESSAGES)).size === 4,
  );
}

main();

console.log(`\n结果：${pass} 通过，${fail} 失败`);

if (fail > 0) {
  process.exit(1);
}
