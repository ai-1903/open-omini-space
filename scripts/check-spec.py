#!/usr/bin/env python3
"""文案规范检查器：提交信息、代码注释、用户可见文案，一套规则。

用法
    python3 scripts/check-spec.py --staged      只查这次暂存的新增行（提交钩子用）
    python3 scripts/check-spec.py --range main..x  只查一段提交范围里新增的行（合并前复跑用）
    python3 scripts/check-spec.py --self-test   自测：钉住范围模式与词表的行为
    python3 scripts/check-spec.py --all         全库统计，只报告不拦（清存量用）
    python3 scripts/check-spec.py 路径 [路径…]   查指定文件

退出码
    0  通过
    1  有违规（--all 与首个提交除外，两者恒为 0）

仓库里还没有 HEAD 时（首个提交），--staged 拿空树当基准，全仓每一行都会被
算成新增行。此场景下没有存量作参照，判据不成立，因此只报告不拦。
见 main() 里的 initial_commit。

三条规则（管理员 2026-09-19 定，三处文案统一）
    禁止 Markdown
    禁止 Emoji
    禁止口语化

它只管新增的行。存量有几千条旧写法（警告符号与等号分节线曾经是明文允许的，
见 commit-spec.md 那次裁定的痕迹），一次全查会把所有人的提交都挡住 ——
而挡住的那些改动与注释风格无关。存量用 --all 看规模，分批清。

注意：这份脚本是 commit-spec.md 与 docs-spec.md 的可执行形式。改了规则要同时改那两份。

查两处地方：代码注释，以及字符串字面量与 JSX 文本 —— 后者是用户可见文案在代码里
的落点。两处走同一套规则。

绕闸被明令禁止（管理员 2026-09-19 与 2026-09-20 两次明示）。不要用 --no-verify：
钩子拦不住它，因为该开关按设计跳过全部提交钩子；但合并前会拿 --range 把候选改动
重查一遍，绕过的人在合并关被拦下。
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

# ── 可调开关 ────────────────────────────────────────────────────────────────

# 只查这些后缀的文件的注释。其它语言的项目里这个脚本不会被调用（见 pre-commit 薄壳），
# 但本仓库将来加了别的语言时，在这里补一个。
SOURCE_SUFFIXES = (
    ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
    ".css", ".scss",
    ".py", ".sh", ".sql", ".swift",
    ".md", ".mdx",
)

# 全库统计时跳过的目录。产物、依赖与版本库内部都不是源码，且前两个可能很大。
SKIP_DIRS = frozenset({
    ".git", ".next", ".swiftpm", "build", "DerivedData", "dist",
    "node_modules", "vendor", "xcuserdata",
})

# Markdown 文件里，整篇都是给人读的文字，没有注释与字符串字面量之分。
MARKDOWN_DOC_SUFFIXES = (".md", ".mdx")

# 这两条对代码注释成立，对 Markdown 文档不成立：注释里出现一个 Markdown 标题是
# 装饰，而文档的标题就是标题；表格分隔行同理，那是表格语法本身。其余几类
# （粗体、引用块、删除线、装饰分隔线）对文档一样适用，照查。
MARKDOWN_DOC_SKIP = ("行首标题", "表格分隔行")

# 注释符按语言分。做成通用的一套会误伤：CSS 的 `#id` 选择器、Python 的 `//` 整除、
# shell 里 URL 的 `//`，都会被当成注释开头。判据是后缀，不是「有没有这个字符」。
HASH_COMMENT_SUFFIXES = (".py", ".sh")
DASH_COMMENT_SUFFIXES = (".sql",)

# 表示「通过 / 失败」的实义记号。commit-spec.md §2.2 明文允许，本次没有推翻。
ALLOW_CHECK_CROSS = True

# 单行超过这个长度时不查口语词 —— 长行多半是数据、正则或协议串，查了全是误伤。
# Emoji 与 Markdown 不受此限：那两类命中就是命中。
VERBOSE_LINE_LIMIT = 600

# ── 规则 ────────────────────────────────────────────────────────────────────

# Emoji 与各类装饰符号。区间取宽一点：宁可多拦一个符号，也不要放过一个表情。
EMOJI_RANGES = (
    (0x2190, 0x21FF),   # 箭头（含 -> 那个形状的 U+2192）
    (0x2300, 0x23FF),   # 技术符号，含 ⌘ 一类
    (0x2460, 0x24FF),   # 带圈数字
    (0x25A0, 0x27BF),   # 几何图形、杂项符号、装饰符（含 ⚠ U+26A0、★ U+2605）
    (0x2B00, 0x2BFF),   # 杂项符号与箭头
    (0xFE0F, 0xFE0F),   # 变体选择符（emoji 呈现）
    (0x1F000, 0x1FAFF), # 表情、图示、补充符号
)

# 允许的记号，从 Emoji 判定里摘出去。
CHECK_CROSS = ("✓", "✗")

# Markdown 与装饰性排版。每一对是 (名字, 正则)。
MARKDOWN_PATTERNS = (
    ("粗体", re.compile(r"\*\*[^*\n]+\*\*")),
    ("行首标题", re.compile(r"^\s*#{1,6}\s", re.MULTILINE)),
    ("行首引用", re.compile(r"^\s*>\s", re.MULTILINE)),
    ("删除线", re.compile(r"~~[^~\n]+~~")),
    ("装饰分隔线", re.compile(r"[─═━]{3,}|-{4,}")),
    ("表格分隔行", re.compile(r"^\s*\|?[\s:-]*\|[\s:|-]*$", re.MULTILINE)),
)

# 口语与指代词表。管理员 2026-09-19：违规词全部屏蔽，不拿误伤当借口放水。
# 误伤由下面的 ALLOWED_PHRASES 兜，而不是靠少收词。四个族分开列，便于日后按族收紧。
COLLOQUIAL_TERMS = (
    # 一、第三人称与指示代词。对话里可以指着屏幕说「这批」，写下来就悬空了。
    "它们", "它俩", "这俩", "那俩",
    "这一块", "这一片", "这一边", "那一片", "那一边", "这边", "那边",
    "这块", "那块", "这批", "那批", "这一批", "那一批", "这批人", "那批人",
    "这个东西", "那个东西", "这些东西", "那些东西",
    "这一处", "那一处", "这个地方", "那个地方",
    # 二、语气词。它们只承担口气，不承担信息。
    "呗", "嘛", "啦", "呀", "哦", "噢", "咯", "嘿", "哈", "呐",
    # 三、口语副词与连词。
    "其实", "反正", "干脆", "索性", "恰好", "碰巧", "顺手", "压根",
    "倒是", "偏偏", "居然", "竟然", "总归", "好歹", "差不多",
    # 四、口语动词与量词。
    "搞", "弄", "堵住", "杵着", "一堆", "好多", "挺多", "挺明显",
    "看着心烦", "弄清楚", "搞清楚",
    # 五、指示代词与第三人称。站主 2026-09-19：它全部用明确指代，禁止第三人称
    # 代词；这可以用「该」代替。这两个字因此按单字收 —— 而它们构成的词
    # （这一块、那样）本来就在上面第一族里。
    "这", "那", "它",
    # 六、口语里的「挂」与「关掉」。挂本身不是专业名词，专业的是「挂载」那一批，
    # 走白名单。
    "挂", "关掉", "关上", "关一下",
    # 七、消极与失效。站主 2026-09-19 点名「废」。
    # 只收这一族里无可替代性最低的几个：「失效」暂不收，它常是必要的状态描述
    # （凭据失效、会话失效），而在错误提示里也是正常写法。
    "作废", "废弃", "废掉", "報废",
    # 八、指示代词与反身代词（管理员 2026-09-20 点名）。
    # 单字形式已按单字收；本族收的是与量词组成的词组，收进来只为让报错
    # 指名道姓 —— 命中单字时，词组本来也已经违规。
    "这个", "那个", "这一", "那一", "另一类", "自己",
    # 九、口语动词与形容词（管理员 2026-09-20 点名）。
    # 头一个字按单字收，正当搭配见白名单；第二个是常见的否定式，书面语里
    # 多半可换成「无」「未」「不含」。
    "整", "没有",
    # 十、黑话（docs-spec 第六章点名）。书面语里写「执行」「运行」。
    "跑",
    # 十一、自称（docs-spec 第六章）。文稿里不出现自指复数。
    "我们",
)

# 命中上面词表、但属于正当用法的词。判据是它们在技术写作里无可替代。
# 单字词（搞、弄、整）不整词收，是因为「整理」「完整」「整数」这类正当词太多，
# 收了之后白名单会长得比词表还长，而那是把规则藏进例外里。
ALLOWED_PHRASES = (
    # 含「它」的正当词。注意「其他」写作人字旁的他，不含「它」，但要一并列出，
    # 因为替换是按子串做的，漏了会误伤。
    "其他", "其它", "其余", "其中",
    # 含「挂」的技术词。挂载（mount）、挂起（suspend）、挂件（widget）都是标准译名，
    # 收「挂」单字的前提就是这一行要齐。
    "挂载", "挂起", "挂件", "挂靠", "悬挂", "挂钩", "挂断", "挂接", "挂账",
    # 含「那」的正当词。「刹那」是量词，与技术术语同类。
    "刹那",
    "具体", "具备", "工具", "条件", "事件", "文件", "部件",
    "整齐", "完整", "整理", "整数", "整体",
    "差不多",  # 保留：它是「近似」的一种说法，句子里常作实义
    # 第九族单字动词的正当搭配。前提是本栏要齐 —— 整行、整页、整屏、整张、
    # 整段、整块、整份、整串、整条、整轮、整批、整组、整键、整棵、整站、
    # 整篇、整章、整本、整封、整类、整表、整列、整日、整点、整型、整合、
    # 工整，连同上面已有的整齐、完整、整理、整数、整体，都是术语。
    "整行", "整页", "整屏", "整张", "整段", "整块", "整份", "整串",
    "整条", "整轮", "整批", "整组", "整键", "整棵", "整站", "整篇",
    "整章", "整本", "整封", "整类", "整表", "整列", "整日", "整点",
    "整型", "整合", "工整", "调整",
)


def is_emoji(char: str) -> bool:
    if ALLOW_CHECK_CROSS and char in CHECK_CROSS:
        return False

    point = ord(char)
    return any(low <= point <= high for low, high in EMOJI_RANGES)


def find_emoji(text: str) -> str:
    for char in text:
        if is_emoji(char):
            name = unicodedata.name(char, "未知符号")
            return f"{char}（{name}）"
    return ""


def find_markdown(text: str, is_markdown_doc: bool = False) -> str:
    for name, pattern in MARKDOWN_PATTERNS:
        if is_markdown_doc and name in MARKDOWN_DOC_SKIP:
            continue

        match = pattern.search(text)
        if match:
            return f"{name}：{match.group(0).strip()[:40]}"
    return ""


def markdown_doc_lines(lines: list[str]) -> dict[int, str]:
    """Markdown 文档的行号到正文：逐行都算文案。

    与代码文件不同，这里不做任何提取。文档的每一行都是给人读的，少查一段就等于
    给「在这段里随便写」开了一个口子，而文档正是最容易被绕过的一处。
    """
    return {index: raw for index, raw in enumerate(lines, start=1) if raw.strip()}


def find_colloquial(text: str) -> str:
    if len(text) > VERBOSE_LINE_LIMIT:
        return ""

    for allowed in ALLOWED_PHRASES:
        text = text.replace(allowed, "")

    # 一次报全。只报第一个命中的话，人改一个再被拦下一个，改五次才过一行。
    hits = [term for term in COLLOQUIAL_TERMS if term in text]
    return "、".join(hits)


# ── 注释的提取 ──────────────────────────────────────────────────────────────


def comment_lines(path: Path, lines: list[str]) -> dict[int, str]:
    """行号到注释正文。行号是 1 起的，与 git diff 对齐。

    简易状态机。注释符按后缀分（见 HASH_COMMENT_SUFFIXES 与 DASH_COMMENT_SUFFIXES）：

      `#`    Python、shell。整行与行尾，注释符剥掉再查。
      `--`   SQL。整行与行尾，注释符剥掉再查。
      `//`   C 系。整行与行尾。
      `/* */` C 系。块。

    剥掉注释符是必要的，不是顺手：`# 说明` 这一行若把 `#` 一起交上去，会被
    「行首标题」那条规则判成 Markdown 标题 —— 而每一个 shell 注释都会长成那样。

    它不解析字符串，所以一行里 `"//"` 出现在字面量中时会被误认成注释。
    这个方向是安全的：误认的结果是多查一段文本，而不是漏掉一条注释；
    而真出现这种情况时，那一行本身大概率也在违规（它含有那些字符）。
    """
    found: dict[int, str] = {}
    in_block = False
    hash_style = path.suffix in HASH_COMMENT_SUFFIXES
    dash_style = path.suffix in DASH_COMMENT_SUFFIXES

    for index, raw in enumerate(lines, start=1):
        line = raw.rstrip("\n")

        if in_block:
            found[index] = line
            if "*/" in line:
                in_block = False
            continue

        stripped = line.strip()

        if hash_style:
            marker = line.find("#")
            if marker >= 0:
                body = line[marker:].lstrip("#").strip()
                if body:
                    found[index] = body
            continue

        if dash_style:
            marker = line.find("--")
            if marker >= 0:
                body = line[marker:].lstrip("-").strip()
                # drizzle 生成的语句分隔标记写作 `--> statement-breakpoint`，
                # 剥掉 `--` 后以 `>` 开头，会被行首引用规则误判成 Markdown。
                # 该标记由工具写入、不承载文案，因此不参与检查。
                if body and not body.startswith("> statement-breakpoint"):
                    found[index] = body
            continue

        if stripped.startswith("/*"):
            found[index] = line
            if "*/" not in stripped[2:]:
                in_block = True
            continue

        if stripped.startswith("*"):
            found[index] = line
            continue

        marker = line.find("//")
        if marker >= 0:
            found[index] = line[marker:]

    return found


# ── 字符串字面量与 JSX 文本的提取 ───────────────────────────────────────────


STRING_PATTERN = re.compile(r"""(["'`])((?:\\.|(?!\1).)*)\1""")

# 组件里直接写着的正文，例如 `<p>还没有已发布的文章</p>`。只认同一行内
# `>` 与 `<` 之间、且含中日韩字的片段 —— 少了字界的条件，`a > b < c`
# 这类比较也会被当成文案。
JSX_TEXT_PATTERN = re.compile(r">([^<>{}]*[一-鿿][^<>{}]*)<")

JSX_SUFFIXES = (".tsx", ".jsx")

# 词表那份文件自己不查口语：它把禁用的字面量当数据列着，查它必然全红。
# 只免口语一类，Emoji 与 Markdown 照查。判据是路径逐字相等，别处免不了。
TERM_LIST_FILE = Path(__file__).resolve()


def literal_lines(path: Path, lines: list[str]) -> dict[int, str]:
    """行号到该行里的字符串字面量与 JSX 文本。

    用户可见的文案多半落在这里，而它不是注释 —— 管理员 2026-09-20 把它并进
    同一套规则。取的是简易正则，不解析语法：漏掉一段文本是少查，把代码
    当文案查是误伤，而误伤会让人开始绕闸。
    """
    found: dict[int, str] = {}
    jsx = path.suffix in JSX_SUFFIXES

    for index, raw in enumerate(lines, start=1):
        parts = [match.group(2) for match in STRING_PATTERN.finditer(raw)]

        if jsx:
            parts.extend(match.group(1) for match in JSX_TEXT_PATTERN.finditer(raw))

        body = " ".join(part for part in parts if part.strip())
        if body:
            found[index] = body

    return found


# ── 两种模式 ────────────────────────────────────────────────────────────────


def parse_added_lines(diff: str) -> dict[str, set[int]]:
    """`git diff --unified=0` 的输出里，新增的行按文件分组。"""
    result: dict[str, set[int]] = {}
    current = ""
    for line in diff.splitlines():
        if line.startswith("+++ b/"):
            current = line[6:]
            result.setdefault(current, set())
            continue

        header = re.match(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@", line)
        if header and current:
            start = int(header.group(1))
            count = int(header.group(2) or 1)
            result[current].update(range(start, start + count))

    return {path: rows for path, rows in result.items() if rows}


def git_added_lines(args: list[str]) -> dict[str, set[int]]:
    completed = subprocess.run(["git", *args], capture_output=True, text=True)
    return parse_added_lines(completed.stdout)


def has_head() -> bool:
    """仓库里有没有 HEAD。首个提交时没有，此时没有存量可作参照。"""
    completed = subprocess.run(
        ["git", "rev-parse", "--quiet", "--verify", "HEAD"],
        capture_output=True,
        text=True,
    )
    return completed.returncode == 0


def staged_changed_lines() -> dict[str, set[int]]:
    """暂存区里新增的行，按文件分组。行号是改后文件里的行号。"""
    return git_added_lines(
        ["diff", "--cached", "--unified=0", "--diff-filter=ACMR", "--no-color"]
    )


def normalize_range(revspec: str) -> str:
    """把两点写法收成三点。

    「这条分支自己加了什么」必须从**合并基点**算起，那是三点写法做的事。两点的
    比的是两棵树的快照：分支落后 main 时，main 自己往前走的那些提交会倒过来算成
    分支新增的行 —— 报出来的全是不属于该作者的存量，而看着像真违规。

    2026-09-20 踩过两次：一次是读错了那一侧的文件，一次就是这个。
    """
    if "..." in revspec:
        return revspec

    if ".." in revspec:
        return revspec.replace("..", "...", 1)

    return revspec


def range_end(revspec: str) -> str:
    """一段提交范围里的「新」那一侧。

    文件内容必须从这一侧读：diff 给出的行号是这一侧的行号，拿工作区那份去对，
    行号相同而内容不同，报出来的全是另一侧的旧文字。
    """
    for sep in ("...", ".."):
        if sep in revspec:
            return revspec.split(sep, 1)[1] or "HEAD"
    return revspec


def read_lines(path: Path, rev: str | None) -> list[str]:
    """按行读一份文件的正文。

    `rev` 为 None 读工作区，为 `:` 读暂存区，其余当作一个 revision 读。
    """
    if rev is None:
        try:
            return path.read_text(encoding="utf-8").splitlines(keepends=True)
        except (OSError, UnicodeDecodeError):
            return []

    spec = f":{path}" if rev == ":" else f"{rev}:{path}"
    completed = subprocess.run(
        ["git", "show", spec], capture_output=True, text=True, errors="replace"
    )
    if completed.returncode != 0:
        return []

    return completed.stdout.splitlines(keepends=True)


def range_changed_lines(revspec: str) -> dict[str, set[int]]:
    """一段提交范围里新增的行，按文件分组。

    存在的理由只有一个：**提交钩子挡不住 `--no-verify`。** 那是 git 的设计，
    钩子在这一层没有别的办法。所以合并前拿这一段把候选的改动重查一遍 ——
    绕过去的人在这里被拦下，而不是在一年后被人发现注释写成了聊天。
    """
    return git_added_lines(
        ["diff", "--unified=0", "--diff-filter=ACMR", "--no-color", normalize_range(revspec)]
    )


def check_file(path: Path, only: set[int] | None, rev: str | None = None) -> list[str]:
    """一个文件里的违规。`only` 为 None 时查全文，`rev` 指明从哪一份读。

    查两处：注释，以及字符串字面量与 JSX 文本 —— 后者是用户可见文案在代码里的
    落点。两处走同一套规则，报错时标出是哪一处，免得改错地方。

    注意 `only` 里的行号与 `rev` 必须同源：行号是从哪个 revision 的 diff 里取的，
    正文就得从哪一个 revision 读。混着来会得到一份「行号对得上内容对不上」的
    报告，而那种报告看起来像真违规。
    """
    lines = read_lines(path, rev)
    if not lines:
        return []

    colloquial = path.resolve() != TERM_LIST_FILE
    is_doc = path.suffix in MARKDOWN_DOC_SUFFIXES
    problems: list[str] = []

    # 文档整篇都是文案；代码文件查两处（注释、字符串字面量与 JSX 文本）。
    bodies_by_where = (
        (("", markdown_doc_lines(lines)),)
        if is_doc
        else (
            ("", comment_lines(path, lines)),
            ("文案·", literal_lines(path, lines)),
        )
    )

    for where, bodies in bodies_by_where:
        for index, body in bodies.items():
            if only is not None and index not in only:
                continue

            checks = [("Emoji", find_emoji(body))]

            # 字符串常量不是一行排版：Markdown 的规则按行首判断（行首 #、行首 >），
            # 拿去查代码里的常量，会把一个以 > 开头的正则判成引用。
            if is_doc or not where:
                checks.append(("Markdown", find_markdown(body, is_markdown_doc=is_doc)))

            if colloquial:
                checks.append(("口语", find_colloquial(body)))

            for label, found in checks:
                if found:
                    problems.append(f"{path}:{index}: [{where}{label}] {found}")

    return problems


# ── 自测 ────────────────────────────────────────────────────────────────────
#
# 2026-09-20 一天之内，范围模式咬了两口：先是读错了那一侧的文件（行号取自分支、
# 正文取自 main），再是两点写法把 main 的前进算成了分支的新增行。两次的成因相同 ——
# **只拿 HEAD 那一条路验过，就以为通了**。
#
# 下面这组钉的就是那几个点。改这个脚本之后跑一次 `--self-test`，比人肉再踩一遍快。


def self_test() -> int:
    bad: list[str] = []

    def same(name: str, got, want) -> None:
        if got != want:
            bad.append(f"    {name}\n      期望 {want!r}\n      实际 {got!r}")

    # 范围归一化：两点一律收成三点。
    same("normalize 两点", normalize_range("main..feat/x"), "main...feat/x")
    same("normalize 三点", normalize_range("main...feat/x"), "main...feat/x")
    same("normalize 单提交", normalize_range("abc123"), "abc123")

    # 读哪一侧：三点与两点取的都是后半段。
    same("range_end 三点", range_end("main...feat/x"), "feat/x")
    same("range_end 两点", range_end("main..feat/x"), "feat/x")
    same("range_end 空后半", range_end("main.."), "HEAD")

    # 正文从 revision 读得出来。**这条路径此前从没被跑过**，两次缺陷都出在它上面。
    # 工作区干净时两份必须逐字相同；有未提交改动时不比 —— 那本来就是两份。
    here = Path(__file__).resolve().relative_to(Path.cwd())
    from_rev = read_lines(here, "HEAD")

    if not from_rev:
        bad.append("    read_lines 从 revision 读不出东西（那条路径又断了）")
    else:
        dirty = subprocess.run(
            ["git", "status", "--porcelain", "--", str(here)],
            capture_output=True,
            text=True,
        ).stdout.strip()

        if not dirty and from_rev != read_lines(here, None):
            bad.append("    工作区干净，而 revision 与工作区两份对不上")

    # 白名单：术语放行，口语拦下。
    for ok in ("调整计数", "整数秒", "完整地址", "整行文本"):
        same(f"白名单放行 {ok}", find_colloquial(ok), "")

    for blocked in ("整个流程", "跑一次", "自己没有校验", "还没有配置"):
        if find_colloquial(blocked) == "":
            bad.append(f"    该拦下的没拦：{blocked}")

    # 注释与字符串分得开。
    lines = ['const a = "编辑中";', "// 一行注释", "/** 块注释 */"]
    same("字符串提取", literal_lines(Path("x.ts"), lines).get(1), "编辑中")
    same("注释提取", comment_lines(Path("x.ts"), lines).get(2), "// 一行注释")

    # 字符串常量不走 Markdown 那几条：按行首判断的规则拿去查常量必然误伤。
    regex_line = ['const p = ">([^<]*)<";']
    same("字符串不查 Markdown", find_markdown(literal_lines(Path("x.ts"), regex_line)[1]), "")

    if bad:
        print("自测没过：\n")
        for line in bad:
            print(line)
        print(f"\n共 {len(bad)} 条。")
        return 1

    print("自测全过。")
    return 0


def main(argv: list[str]) -> int:
    arguments = argv[1:]

    if "--self-test" in arguments:
        return self_test()

    if "--all" in arguments:
        return report_all()

    revspec = None
    if "--range" in arguments:
        at = arguments.index("--range")
        if at + 1 >= len(arguments):
            print("--range 后面缺一段提交范围，例如 main..feat/essay。")
            return 2
        revspec = arguments[at + 1]
        arguments = arguments[:at] + arguments[at + 2 :]

    # 注意：这里是「只查新增行」的开关，而它写过一版错的：判据当时写的是
    # `not arguments`，而 --staged 本身就在 arguments 里 —— 那个条件永远为假，
    # 于是钩子每次都会把整个文件的旧注释翻出来，存量把每一次提交都挡住。
    staged_mode = "--staged" in arguments
    # 首个提交：仓库里还没有 HEAD。此时 `git diff --cached` 拿空树当基准，
    # 全仓每一行都算新增行，存量会被整片报出来。判据是「本次新增的行」，
    # 而首个提交里没有存量作参照，因此只报告不拦。
    initial_commit = staged_mode and not has_head()
    # 显式点名前先算一遍；两种增量模式算的是不同的范围。
    scoped = revspec is not None or staged_mode
    if revspec is not None:
        staged = range_changed_lines(revspec)
    elif staged_mode:
        staged = staged_changed_lines()
    else:
        staged = {}

    # 正文从哪一份读：范围模式读范围末端那一侧，暂存模式读暂存区，其余读工作区。
    # 读错一份，行号就对不上内容 —— 报出来的会是另一侧的旧文字，而看着像真违规。
    read_rev = range_end(revspec) if revspec is not None else (":" if staged_mode else None)

    targets = [a for a in arguments if not a.startswith("--")]
    if scoped and not targets:
        targets = list(staged)
        if not targets:
            return 0

    problems: list[str] = []

    for name in targets:
        path = Path(name)
        if not path.is_file() or path.suffix not in SOURCE_SUFFIXES:
            continue

        # 增量模式只查这一段新增的行；显式点名文件时查全文。
        rows = staged.get(name) if scoped else None
        if scoped and rows is None:
            continue

        problems.extend(check_file(path, rows, read_rev))

    if not problems:
        return 0

    if initial_commit:
        scope = "首个提交"
    elif revspec is not None:
        scope = f"提交范围 {revspec}"
    elif staged_mode:
        scope = "本次暂存"
    else:
        scope = "指定文件"

    if initial_commit:
        print(f"文案规范检查（{scope}，只报告不拦）：\n")
    else:
        print(f"文案规范检查未通过（{scope}，规则见 commit-spec.md 与 docs-spec.md）：\n")

    for problem in problems[:40]:
        print(f"  {problem}")
    if len(problems) > 40:
        print(f"  …另有 {len(problems) - 40} 条")
    print(f"\n共 {len(problems)} 条。")

    if initial_commit:
        print(
            "仓库里还没有 HEAD，比对基准是空树，全仓每一行都算新增行。"
            "报出的是存量，不是本次写进去的，因此不拦。"
            "首个提交之后，规则照旧。"
        )
        return 0

    print("改文案，不要绕闸 —— 绕过验证的改动在合并那一步会被重新查一遍。")
    return 1


def source_paths() -> list[Path]:
    """仓库里该查的每一份源码。

    此处原先写死成 `Path("src")`，而那是 icerya-space 的布局。本脚本后来被
    复制到另一个仓库（App 那一份），根下并没有 `src/` —— 于是 `--all` 恒报
    0 条，读起来像「全库干净」，实际一个文件都没读。

    判据因此改成「从仓库根往下走」，而不认某个固定的目录名：一份闸要被几个
    布局不同的仓库共用，就不能假定其中任何一个的目录结构。
    """
    found: list[Path] = []

    for root, dirs, files in os.walk("."):
        # 就地裁剪，避免走进产物与依赖目录 —— 那两个可能有好几万个文件。
        dirs[:] = [name for name in dirs if name not in SKIP_DIRS]

        for name in files:
            path = Path(root) / name
            if path.suffix in SOURCE_SUFFIXES:
                found.append(path)

    return sorted(found)


def report_all() -> int:
    """全库统计。只报告，不拦。存量是历史，改它要单独排一轮。"""
    totals = {"Emoji": 0, "Markdown": 0, "口语": 0}
    worst: list[tuple[int, str]] = []

    paths = source_paths()

    for path in paths:
        problems = check_file(path, None)
        if not problems:
            continue

        for problem in problems:
            for label in totals:
                if f"[{label}]" in problem:
                    totals[label] += 1

        worst.append((len(problems), str(path)))

    # 扫了几份一并报出来。一份都没扫到时，下面的 0 条并不表示干净。
    print(f"全库统计（只报告，不拦）—— 共查 {len(paths)} 份文件：\n")
    for label, count in totals.items():
        print(f"  {label}: {count}")
    print(f"\n  合计: {sum(totals.values())} 条，分布在 {len(worst)} 个文件")
    print("\n  最多的十个：")
    for count, name in sorted(worst, reverse=True)[:10]:
        print(f"    {count:5d}  {name}")

    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
