/**
 * 登录屏幕的判据探针。
 *
 *   npx tsx scripts/probe-login-screen.ts
 *
 * 只读：不写设置行、不读库、不建会话。五组判据：
 *
 * - 默认值：两侧布局、弥散背景、打勾列表与独立页脚打开，隐藏标题与横版图标关闭
 * - 中心布局不显示打勾列表；两侧布局按开关显示
 * - 遮罩自动档是浅 80% 白与深 70% 黑；自定义档的同步开关只换色相
 * - 图片与视频的模糊默认 100px、饱和度默认 180%
 * - 六种背景样式齐全；/login 已登记、页面文件存在、两个设置项在册且默认值一致
 *
 * 判红的做法：改坏被测项，本脚本必须失败。例如让中心布局照常返回
 * 条目，或把 AUTO_MASK_DARK 的不透明度改掉，对应行都会由 PASS 变 FAIL。
 */

import { existsSync, readFileSync } from "node:fs";

import {
  AUTO_MASK_DARK,
  AUTO_MASK_LIGHT,
  DEFAULT_LOGIN_SCREEN,
  LOGIN_BACKGROUND_TYPES,
  LOGIN_CHECKLIST,
  LOGIN_CHECKLIST_MAX,
  loginChecklistFor,
  loginChecklistItems,
  loginSummary,
  maskSides,
} from "../src/lib/settings/login-screen";
import { SECTIONS, SETTINGS_BY_KEY } from "../src/lib/settings/registry";
import { SITE_ROUTES } from "../src/lib/site-routes";
import { loginScreenSchema, parseLoginScreen } from "../src/lib/validation/login-screen";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
    return;
  }

  fail += 1;
  console.log(`  FAIL  ${label}${detail === "" ? "" : `  (${detail})`}`);
}

function section(name: string): void {
  console.log(`\n${name}`);
}

function main(): void {
  section("一、默认值");
  ok("排版默认两侧", DEFAULT_LOGIN_SCREEN.layout === "split");
  ok("背景默认弥散", DEFAULT_LOGIN_SCREEN.background.type === "diffuse");
  ok(
    "打勾列表默认三条",
    DEFAULT_LOGIN_SCREEN.checklist.length === LOGIN_CHECKLIST.length,
    String(DEFAULT_LOGIN_SCREEN.checklist.length),
  );
  ok("独立页脚默认打开", DEFAULT_LOGIN_SCREEN.standaloneFooter === true);
  ok("隐藏标题默认关闭", DEFAULT_LOGIN_SCREEN.hideTitle === false);
  ok("横版图标默认关闭", DEFAULT_LOGIN_SCREEN.wideIcon === false);

  section("二、打勾列表与排版");
  const split = { ...DEFAULT_LOGIN_SCREEN, layout: "split" as const };
  const center = { ...DEFAULT_LOGIN_SCREEN, layout: "center" as const };
  const custom = { ...split, checklist: ["甲", "乙", "丙", "丁"] };
  ok(
    "两侧布局给出配置里的全部条目",
    loginChecklistFor(custom).join(",") === "甲,乙,丙,丁",
    loginChecklistFor(custom).join(","),
  );
  ok(
    "中心布局不显示打勾列表",
    loginChecklistFor(center).length === 0,
    String(loginChecklistFor(center).length),
  );
  ok("条目被删光时为空", loginChecklistFor({ ...split, checklist: [] }).length === 0);
  ok(
    "对话框的来源与排版无关",
    loginChecklistItems(center).length === LOGIN_CHECKLIST.length,
    String(loginChecklistItems(center).length),
  );
  ok(
    "对话框的来源跟着配置走",
    loginChecklistItems(custom).join(",") === "甲,乙,丙,丁",
  );

  section("二之二、旧布尔值折算成条目");
  const legacyOn = parseLoginScreen({ checklist: true });
  const legacyOff = parseLoginScreen({ checklist: false });
  ok(
    "旧值 true 折算成默认三条",
    legacyOn.checklist.length === LOGIN_CHECKLIST.length,
    String(legacyOn.checklist.length),
  );
  ok("旧值 false 折算成空", legacyOff.checklist.length === 0);
  ok(
    "折算不牵连同为旧数据的排版",
    parseLoginScreen({ layout: "center", checklist: true }).layout === "center",
  );
  ok(
    "条目为空串时校验拒绝",
    !loginScreenSchema.safeParse({ checklist: [""] }).success,
  );
  const blank = loginScreenSchema.safeParse({ checklist: ["甲", ""] });
  ok(
    "空条目点名到第几条",
    !blank.success && blank.error.issues[0]?.message === "第 2 条为空，请填写或删除。",
    blank.success ? "解析未报错" : blank.error.issues[0]?.message,
  );
  const blankFirst = loginScreenSchema.safeParse({ checklist: ["  "] });
  ok(
    "首条为空时点是第 1 条",
    !blankFirst.success &&
      blankFirst.error.issues[0]?.message === "第 1 条为空，请填写或删除。",
    blankFirst.success ? "解析未报错" : blankFirst.error.issues[0]?.message,
  );
  ok(
    "填了值的正常路径仍然通过",
    loginScreenSchema.safeParse({ checklist: ["甲", "乙"] }).success,
  );
  ok(
    "条目超过上限时校验拒绝",
    !loginScreenSchema.safeParse({
      checklist: Array.from({ length: LOGIN_CHECKLIST_MAX + 1 }, (_, i) => `第${i}条`),
    }).success,
  );

  section("三、遮罩");
  const auto = maskSides({ mode: "auto" });
  ok(
    "自动档浅色为 80% 白",
    auto.light.color.toLowerCase() === "#ffffff" && auto.light.opacity === 80,
    `${auto.light.color} ${auto.light.opacity}`,
  );
  ok(
    "自动档深色为 70% 黑",
    auto.dark.color.toLowerCase() === "#000000" && auto.dark.opacity === 70,
    `${auto.dark.color} ${auto.dark.opacity}`,
  );
  ok(
    "常量与自动档同源",
    AUTO_MASK_LIGHT.opacity === 80 && AUTO_MASK_DARK.opacity === 70,
  );

  const followed = maskSides({
    mode: "custom",
    light: { color: "#112233", opacity: 30 },
    darkFollowsLight: true,
    dark: { color: "#445566", opacity: 40 },
  });
  ok("同步打开时深色沿用浅色色相", followed.dark.color === "#112233");
  ok("同步打开时不透明度仍取深色一侧", followed.dark.opacity === 40);

  const separate = maskSides({
    mode: "custom",
    light: { color: "#112233", opacity: 30 },
    darkFollowsLight: false,
    dark: { color: "#445566", opacity: 40 },
  });
  ok("同步关闭时用深色自身颜色", separate.dark.color === "#445566");

  section("四、图片与视频的默认参数");
  const image = parseLoginScreen({
    background: { type: "image", src: "/images/bg.jpg" },
  });
  const imageBackground = image.background.type === "image" ? image.background : null;
  ok(
    "模糊默认 100px",
    imageBackground?.blur === 100,
    String(imageBackground?.blur),
  );
  ok(
    "饱和度默认 180%",
    imageBackground?.saturation === 180,
    String(imageBackground?.saturation),
  );

  const video = parseLoginScreen({
    background: { type: "video", src: "/uploads/demo.mp4" },
  });
  const videoBackground = video.background.type === "video" ? video.background : null;
  ok("视频同样带模糊默认值", videoBackground?.blur === 100);
  ok("视频遮罩默认自动", videoBackground?.mask.mode === "auto");

  section("五、背景样式、路由与注册表");
  const ids = LOGIN_BACKGROUND_TYPES.map((type) => type.id);
  ok(
    "六种背景样式齐全且顺序正确",
    ids.join(",") === "color,gradient,diffuse,tech,image,video",
    ids.join(","),
  );

  ok("/login 登记为 public", SITE_ROUTES["/login"] === "public");
  ok("登录页文件存在", existsSync("src/app/login/page.tsx"));

  const meta = SECTIONS.appearance.find((entry) => entry.id === "login-screen");
  ok("外观组有登录屏幕节", meta?.label === "登录屏幕", String(meta?.label));

  const descriptor = SETTINGS_BY_KEY.get("appearance.loginScreen");
  ok("登录屏幕设置项在册", descriptor !== undefined);
  ok(
    "设置项默认值与纯数据模块一致",
    JSON.stringify(descriptor?.default) === JSON.stringify(DEFAULT_LOGIN_SCREEN),
  );

  const dialog = SETTINGS_BY_KEY.get("users.loginDialogEnabled");
  ok(
    "登录窗开关在用户组的其他节",
    dialog?.group === "users" && dialog?.section === "misc",
    `${dialog?.group}/${dialog?.section}`,
  );

  section("五之二、科技背景走粒子组件");
  const backdropSource = readFileSync(
    "src/components/identity/auth-backdrop.tsx",
    "utf8",
  );
  const cssSource = readFileSync("src/app/globals.css", "utf8");
  ok(
    "科技分支渲染 AnimatedBackdrop 的粒子效果",
    backdropSource.includes("AnimatedBackdrop") &&
      backdropSource.includes('effect="particles"'),
  );
  ok(
    "背景层里不再使用 CSS 网格类",
    !backdropSource.includes("auth-tech-backdrop"),
  );
  ok(
    "globals.css 里不再定义 CSS 网格类",
    !cssSource.includes(".auth-tech-backdrop"),
  );

  section("六、说明文案只有一个来源");
  ok(
    "空列表时与默认条目逐字一致",
    loginSummary([]) === loginSummary(LOGIN_CHECKLIST),
    loginSummary([]),
  );
  ok(
    "默认条目下的说明句",
    loginSummary(LOGIN_CHECKLIST) ===
      "登录后可以管理个人资料，参与评论，管理员账号可进入后台。",
    loginSummary(LOGIN_CHECKLIST),
  );
  ok(
    "不传条目时与空列表同一句",
    loginSummary(null) === loginSummary([]),
  );
  ok(
    "有条目时按条目与顺序生成",
    loginSummary(["甲", "乙"]) === "登录后可以甲，乙。",
    loginSummary(["甲", "乙"]),
  );
  ok(
    "空白项被滤掉后按默认条目",
    loginSummary(["  "]) === loginSummary(LOGIN_CHECKLIST),
  );

  for (const file of [
    "src/components/auth/auth-panel.tsx",
    "src/components/auth/user-menu.tsx",
  ]) {
    ok(
      `${file} 里不含写死的说明句`,
      !readFileSync(file, "utf8").includes("登录后可以"),
    );
  }

  console.log(`\n${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
