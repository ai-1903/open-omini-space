/**
 * 对话脚本的读写互为逆运算。
 *
 *   npx tsx scripts/probe-chat-script.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这条值得单独立一个探针
 * ══════════════════════════════════════════════════════════════════════════
 * 编辑对话走的是「把消息拼成文本、让作者改、再读回来」。那两个函数**必须互为
 * 逆运算** —— 否则「打开编辑器、什么都不改、按确定」会把内容改掉。
 *
 * 那是一种最难发现的损失：作者没做任何修改，而内容变了。他不会怀疑编辑框，
 * 会去怀疑保存、同步、甚至自己记错了。
 *
 * 所以这里钉住：拼出去再读回来，参与者与消息**逐条相等**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它原本要桩掉 CSS，现在不用了
 * ══════════════════════════════════════════════════════════════════════════
 * 这两个函数住在渲染件里的时候，那个文件 import 了 `BlockEllipsis` 与
 * `insert-form`，那一串里有 `katex.css` 那样的样式表 import —— Node 直接读会
 * 当成 JavaScript 解析，并报一个与真正原因毫无关系的语法错。所以这里桩过
 * `.css`。
 *
 * 2026-09-18 它们搬到了 `lib/lexical/chat-script.ts`（见那个文件的文件头），
 * 那个模块是纯的：不 import React、不 import 任何组件、不 import 任何样式。
 * 桩因此没有存在的理由了 —— 留着它反而会让下一个人以为这一支还依赖样式表。
 */

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
    return;
  }

  fail += 1;
  console.log(`  ✗ ${label}${detail === "" ? "" : `  ← ${detail}`}`);
}

type Message = { id: string; sender: string; content: string };

async function main(): Promise<void> {
  /*
    ⚠️ 这两个函数 2026-09-18 从渲染件搬到了 `lib/lexical/chat-script.ts`。

    搬的原因是编辑器那块表单改成结构化的之后，表单与渲染件两边都要用它们 ——
    留在渲染件里会与表单绕成一个 import 环。搬到 `lib/` 顺带让这个探针不必再
    桩掉 CSS：那个文件是纯的，不 import React、也不 import 任何组件。
  */
  const { chatFromScript, chatScriptOf } = await import(
    "../src/lib/lexical/chat-script"
  );

  /* ------------------------------------------------------------------------ */
  /* 往返                                                                      */
  /* ------------------------------------------------------------------------ */
  {
    const messages: Message[] = [
      { id: "m0", sender: "甲", content: "这个模块加载不上去" },
      { id: "m1", sender: "乙", content: "dmesg 里报什么" },
      { id: "m2", sender: "甲", content: "unknown symbol" },
    ];

    const back = chatFromScript(chatScriptOf(messages));

    ok(
      "拼出去再读回来，消息逐条相等",
      JSON.stringify(back.messages.map((m) => [m.sender, m.content])) ===
        JSON.stringify(messages.map((m) => [m.sender, m.content])),
      JSON.stringify(back.messages),
    );
    ok(
      "参与者按首次出现的顺序推出来",
      back.participants.map((p) => p.name).join(",") === "甲,乙",
      back.participants.map((p) => p.name).join(","),
    );
  }

  /* ------------------------------------------------------------------------ */
  /* 两种冒号                                                                  */
  /* ------------------------------------------------------------------------ */
  {
    const half = chatFromScript("甲: 半角冒号");
    const full = chatFromScript("甲：全角冒号");

    ok(
      "半角冒号也认（作者切到英文输入法时打的就是它）",
      half.messages[0]?.sender === "甲" && half.messages[0]?.content === "半角冒号",
      JSON.stringify(half.messages[0]),
    );
    ok(
      "全角冒号认（中文输入法下打的是它）",
      full.messages[0]?.sender === "甲" && full.messages[0]?.content === "全角冒号",
      JSON.stringify(full.messages[0]),
    );
  }

  /* ------------------------------------------------------------------------ */
  /* 各式各样的行                                                              */
  /* ------------------------------------------------------------------------ */
  {
    const parsed = chatFromScript(
      ["甲：第一句", "", "乙：第二句", "没有冒号的一整行", "   ", "丙：第三句"].join("\n"),
    );

    ok(
      "空行跳过（它是排版，不是一条空消息）",
      !parsed.messages.some((m) => m.content === ""),
      JSON.stringify(parsed.messages.map((m) => m.content)),
    );
    ok(
      "没有冒号的那一行整行当内容，**不丢**",
      parsed.messages.some((m) => m.content === "没有冒号的一整行"),
      JSON.stringify(parsed.messages.map((m) => m.content)),
    );
    ok(
      "那一行的发言人是空串（而不是把前一个人的名字接上去）",
      parsed.messages.find((m) => m.content === "没有冒号的一整行")?.sender === "",
    );
    ok(
      "内容里的冒号不会被当成新的分隔（只切第一处）",
      chatFromScript("甲：他说：你好").messages[0]?.content === "他说：你好",
      chatFromScript("甲：他说：你好").messages[0]?.content,
    );
    ok(
      "参与者去重且保序",
      parsed.participants.map((p) => p.name).join(",") === "甲,乙,丙",
      parsed.participants.map((p) => p.name).join(","),
    );
  }

  /* ------------------------------------------------------------------------ */
  /* 头像                                                                      */
  /* ------------------------------------------------------------------------ */
  {
    const parsed = chatFromScript(
      ["甲[https://example.com/a.png]：你好", "甲：在的", "乙：来了"].join("\n"),
    );

    ok(
      "首次出现时方括号里的地址被读成头像",
      parsed.participants.find((p) => p.id === "甲")?.avatar ===
        "https://example.com/a.png",
      JSON.stringify(parsed.participants),
    );
    ok(
      "后面那一行没写头像，沿用同一个参与者（不会被覆盖成 undefined）",
      parsed.participants.filter((p) => p.id === "甲").length === 1 &&
        parsed.participants.find((p) => p.id === "甲")?.avatar !== undefined,
      JSON.stringify(parsed.participants),
    );
    ok(
      "没给头像的那个人就没有 avatar 这一项",
      parsed.participants.find((p) => p.id === "乙")?.avatar === undefined,
      JSON.stringify(parsed.participants.find((p) => p.id === "乙")),
    );

    /*
      ⚠️ 往返要**稳定**，不是「一次对」。

      头像只在首次出现时写一遍，所以拼出来的脚本应当与读进去的那个一模一样 ——
      逐字节相同。不钉这一条的话，往返几次之后脚本可能越写越长（每次都补一遍头像），
      或者头像在某一次往返里丢掉。
    */
    const script = ["甲[https://example.com/a.png]：你好", "甲：在的", "乙：来了"].join("\n");

    ok(
      "拼出去与读进来逐字节相同（往返稳定）",
      chatScriptOf(parsed.messages, parsed.participants) === script,
      JSON.stringify(chatScriptOf(parsed.messages, parsed.participants)),
    );

    const changed = chatFromScript("甲[https://b.png]：你好\n甲[https://c.png]：在的");

    ok(
      "同一个人的头像写第二次时**更新**它（作者想改头像的自然做法）",
      changed.participants.find((p) => p.id === "甲")?.avatar === "https://c.png",
      JSON.stringify(changed.participants),
    );

    ok(
      "空方括号不算头像（不写的人不该得到一个空串）",
      chatFromScript("甲[]：你好").participants[0]?.avatar === undefined,
      JSON.stringify(chatFromScript("甲[]：你好").participants),
    );
    ok(
      "名字里不会把方括号吃进去（解析器不贪心）",
      chatFromScript("甲[a]：你好").messages[0]?.sender === "甲",
      String(chatFromScript("甲[a]：你好").messages[0]?.sender),
    );

    /*
      内容里出现方括号不该被误读 —— 方括号只认紧跟在名字后面、冒号前面那一段。
    */
    ok(
      "内容里的方括号不受影响",
      chatFromScript("甲：看这个[x]很好看").messages[0]?.content === "看这个[x]很好看",
      String(chatFromScript("甲：看这个[x]很好看").messages[0]?.content),
    );
  }

  /* ------------------------------------------------------------------------ */
  /* 空输入                                                                    */
  /* ------------------------------------------------------------------------ */
  {
    const empty = chatFromScript("");

    ok("空串得到零条消息（调用方据此不插空块）", empty.messages.length === 0);
    ok("空串得到零个参与者", empty.participants.length === 0);
  }
}

void main().then(
  () => {
    console.log("");

    if (fail > 0) {
      console.log(`失败 ${fail}，通过 ${pass}`);
      process.exit(1);
    }

    console.log(`全部通过（${pass} 条）`);
  },
  (error: unknown) => {
    console.error("探针本身出错：", error);
    process.exit(1);
  },
);
