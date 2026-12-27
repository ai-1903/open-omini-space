"use client";

import * as React from "react";

import { registerAutoLink, type LinkMatcher } from "@lexical/link";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";

/**
 * 作者敲出一个地址时，就地把它变成链接。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么不再提供「插入链接」这个入口
 * ══════════════════════════════════════════════════════════════════════════
 * 先前工具栏的溢出菜单里有一项「链接」，点开弹一个 `window.prompt` 问地址。
 * 那条路是多余的：地址是**作者本来就要打出来的字**，把它打在正文里再走一次
 * 对话框，等于让同一份信息输入两遍。而对话框还带一串自己的毛病 ——
 * 阻塞页面、样式不受控、取消之后留下半个操作。
 *
 * 于是改成识别：地址敲进去就是链接。这也是读者那一边的预期 ——
 * 前台文章里一串可见的地址，本来就该是可点的。
 *
 * ⚠️ 覆盖的是「常规链接」这一种。给**任意一段文字**挂地址（「点这里」）不在这
 * 条路的范围内 —— 那个需求与「地址自动可点」是两件事，不要混进来。
 */

/*
  ⚠️ 两个匹配器都写在模块作用域。

  `LexicalAutoLinkPlugin` 会拿 `matchers` 的**引用**去注册；每次渲染都新建一个
  数组的话，注册会被反复拆掉重建，表现为「链接偶尔变、偶尔不变」。
*/

/**
 * 地址。
 *
 * ⚠️ 字符集里**刻意不含中文与全角标点** —— 中文写作里地址后面紧跟「，」「。」
 * 或汉字是常态（「见 https://a.com，那里有」），包含进去的话链接会一直吞到
 * 句子末尾。
 */
const URL_PATTERN =
  /(?:https?:\/\/|www\.)[-a-zA-Z0-9@:%._+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b(?:[-a-zA-Z0-9()@:%_+.~#?&/=]*)/;

/** 邮箱。它同样是被打出来的字，同样该可点。 */
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;

/**
 * 句末标点。
 *
 * ⚠️ 这一条是必须的，不是打磨。
 *
 * `.` 与 `~` 这些字符在地址内部是合法的，所以上面的字符集必须收它们；可收进来
 * 之后，「见 https://a.com.」这种写法里那个句号也会被算进地址 —— 链接变成
 * `https://a.com.`，而那个**打不开**。作者看不出区别（下划线画在两个看起来一样
 * 的东西下面），点开才知道。
 *
 * 所以匹配到的整串末尾要再削一次。只削末尾，中间的标点照留。
 */
const TRAILING_PUNCTUATION = /[.,;:!?~]+$/;

function matcherOf(pattern: RegExp): LinkMatcher {
  return (text) => {
    const match = pattern.exec(text);

    if (match === null) return null;

    const shown = match[0].replace(TRAILING_PUNCTUATION, "");

    // 削完之后什么都不剩（比如整串就是一个句号）—— 那不是链接。
    if (shown === "") return null;

    return {
      index: match.index,
      length: shown.length,
      text: shown,
      /*
        ⚠️ 补协议要按**削过的**那串判，不是按原始的 `match[0]`。
        两者只差一个末尾标点，但判据用的是 `startsWith`，差一个字符就会让
        `www.` 开头的地址被当成已有协议、从而拿不到 `https://` 前缀。
      */
      url: /^https?:\/\//i.test(shown) ? shown : `https://${shown}`,
    };
  };
}

/* 导出是给 `scripts/probe-autolink.ts` 用的：自动识别成不成立，只有真跑一遍才知道。 */
export const MATCHERS: readonly LinkMatcher[] = [
  matcherOf(URL_PATTERN),
  matcherOf(EMAIL_PATTERN),
];

/**
 * 链接后面允许紧跟哪些字符。
 *
 * Lexical 自带的是 `/[.,;\s]/`，只认半角。判据是「链接之后的文本要以分隔符开头」
 * （`isNextNodeValid`），而中文写作里「见 https://a.com，正文继续」是常态，全角逗号
 * 不在表里，链接于是根本不建立。探针 `scripts/probe-autolink.ts` 覆盖了该情形。
 *
 * 不能只用 React 的 `LexicalAutoLinkPlugin`：props 里没有 `separatorRegex`，传不进去。
 * 所以直接调 `registerAutoLink`，代价是少了「AutoLinkNode 没注册」的开发期提示 ——
 * 而节点在 `CONTENT_NODES` 里，一直有。
 */
export const SEPARATOR = /[.,;，。、；：！？…）】》」』\s]/;

export function AutoLinkPlugin() {
  const [editor] = useLexicalComposerContext();

  React.useEffect(
    () =>
      registerAutoLink(editor, {
        matchers: MATCHERS as LinkMatcher[],
        /*
          两个空数组不能省。`registerAutoLink` 的默认值只在整份 config 省略时生效，
          一旦传了对象，`excludeParents.some(...)` 就会在变换里读 undefined 并抛错，
          表现是编辑器一打字就崩。
        */
        changeHandlers: [],
        excludeParents: [],
        separatorRegex: SEPARATOR,
      }),
    [editor],
  );

  return null;
}
