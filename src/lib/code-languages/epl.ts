import type { LanguageFn } from "highlight.js";

/**
 * 易语言（EPL）的 highlight.js 语法定义。
 *
 * 易语言关键字含中文，highlight.js 默认的 keyword 编译按单词边界匹配，
 * 无法命中中文词，因此关键字与结构指令都写成显式规则。
 */

const STRUCT_WORDS = [
  "程序集变量",
  "程序集",
  "支持库",
  "子程序",
  "局部变量",
  "全局变量",
  "数据类型",
  "DLL命令",
  "参数",
  "版本",
  "常量",
  "成员",
] as const;

const FLOW_DOT_WORDS = [
  "如果真结束",
  "如果结束",
  "判断开始",
  "判断结束",
  "计次循环首",
  "计次循环尾",
  "变量循环首",
  "变量循环尾",
  "判断循环首",
  "判断循环尾",
  "循环判断首",
  "循环判断尾",
  "如果真",
  "如果",
  "否则",
  "判断",
  "默认",
] as const;

const FLOW_BARE_WORDS = ["跳出循环", "到循环尾", "返回", "结束"] as const;

const TYPE_WORDS = [
  "双精度小数型",
  "日期时间型",
  "子程序指针",
  "长整数型",
  "短整数型",
  "整数型",
  "文本型",
  "逻辑型",
  "小数型",
  "字节型",
  "字节集",
  "通用型",
] as const;

const LITERAL_WORDS = ["真", "假"] as const;

function alternatives(words: readonly string[]): string {
  return [...words].sort((left, right) => right.length - left.length).join("|");
}

function dotDirectivePattern(words: readonly string[]): RegExp {
  return new RegExp(
    `\\.(?:${alternatives(words)})(?![\\w\\u4e00-\\u9fff])`,
  );
}

function bareWordPattern(words: readonly string[]): RegExp {
  return new RegExp(
    `(?<![\\w\\u4e00-\\u9fff])(?:${alternatives(words)})(?![\\w\\u4e00-\\u9fff])`,
  );
}

const STRUCT_PATTERN = dotDirectivePattern(STRUCT_WORDS);
const FLOW_DOT_PATTERN = dotDirectivePattern(FLOW_DOT_WORDS);
const FLOW_BARE_PATTERN = bareWordPattern(FLOW_BARE_WORDS);
const TYPE_PATTERN = bareWordPattern(TYPE_WORDS);
const LITERAL_PATTERN = bareWordPattern(LITERAL_WORDS);

const epl: LanguageFn = (hljs) => ({
  name: "EPL",
  aliases: ["eyuyan", "易语言"],
  case_insensitive: false,
  contains: [
    hljs.COMMENT("'", "$"),
    {
      className: "string",
      begin: /“/,
      end: /”/,
    },
    {
      className: "string",
      begin: /"/,
      end: /"/,
      illegal: /\n/,
      contains: [hljs.BACKSLASH_ESCAPE],
    },
    {
      className: "meta",
      begin: STRUCT_PATTERN,
    },
    {
      className: "keyword",
      begin: FLOW_DOT_PATTERN,
    },
    {
      className: "keyword",
      begin: FLOW_BARE_PATTERN,
    },
    {
      className: "type",
      begin: TYPE_PATTERN,
    },
    {
      className: "literal",
      begin: LITERAL_PATTERN,
    },
    {
      className: "symbol",
      begin: /#[\w一-鿿]+/,
    },
    hljs.NUMBER_MODE,
  ],
});

export default epl;
