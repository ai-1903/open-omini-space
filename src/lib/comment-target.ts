/**
 * 一条评论挂在**什么**上面。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这是一个判别联合，而不是「文章标题 + 文章 slug 两个可空字段」
 * ══════════════════════════════════════════════════════════════════════════
 * 评论原先只挂文章，于是后台审核列表读的是 `articleTitle` / `articleSlug`。瞬息也能
 * 挂评论之后（`comments.moment_id`，迁移 0022），那个形状开始**撒谎**：一条瞬息评论
 * 拿到的 `articleTitle` 是 null，而它并不是「文章不存在」。
 *
 * 摆在面前的两条路：
 *
 *   ① 再加一组 `momentId` / `momentTitle` —— 字段随目标种类线性增长，每加一种都要在
 *      读取、渲染、菜单里各补一个分支，而且「两个 id 同时非空」这种状态在类型上是
 *      合法的（数据库那边有排他弧挡着，类型这一层没有）。
 *   ② 提成一个判别联合 —— 非法状态**表达不出来**，渲染侧 `switch`/三元由 tsc 保证
 *      穷尽，加新目标时编译器会把该改的地方一处处指出来。
 *
 * 选了后者。该形状与 comments_exactly_one_target 排他弧（num_nonnulls(article_id,
 * moment_id, essay_id) = 1）是同一件事在两层的表达：数据库保证只能位于一个对象之上，
 * 类型保证读出来只有一个形态。
 *
 * 加新目标时编译器会把该改的地方一处处指出来，该说法应验过两次，最近一次是加随笔：
 * 改完本联合，commentTargetHref、commentTargetLabel、后台的若干 switch 会当场报
 * 「不是所有分支都返回」。该结果是当初选判别联合而不是再加一组可空字段换来的：
 * 后者在增加目标类型时，漏掉一处不会报错，只会渲染出一个空字符串。
 *
 * ── 为什么这个文件不 import "server-only" ────────────────────────────────
 * 后台的行操作菜单是**客户端组件**，它要拿这个类型和下面那两个函数去渲染「查看原文」。
 * 类型本身在编译后不存在，但 `commentTargetHref` 是真的会被打进客户端包的代码 ——
 * 所以这个模块必须保持无副作用、不碰数据库、不引入服务端依赖。
 */

export type CommentTarget =
  | { kind: "book"; id: string; title: string; slug: string }
  | {
      kind: "article";
      id: string;
      title: string;
      /** 文章地址用的是 slug，不是 id —— 见 `site-routes.ts` 的 `/posts/[slug]`。 */
      slug: string;
    }
  | {
      kind: "essay";
      id: string;
      /**
       * 随笔有自己的标题，不需要像瞬息一样现裁一段。
       *
       * 与文章一样是 title，但多带 slug：随笔的地址是 /essays/<slug>。
       */
      title: string;
      /** 随笔地址用的是 slug，不是 id，见 site-routes.ts 的 /essays/[slug]。 */
      slug: string;
    }
  | {
      kind: "moment";
      id: string;
      /**
       * 瞬息的「标题」是**正文的摘要**。
       *
       * 它没有标题字段 —— 那是一张 Twitter 式的时间流，一条瞬息就是一段话。后台审核
       * 需要的是「这条评论是在说哪一条」，所以由读取那一侧从正文截一段出来当标题。
       * 截断规则在 `services/comments.ts` 的 `summariseMoment()`。
       */
      title: string;
    };

/**
 * 目标的公开地址。
 *
 * 三条路由的中文名与表名都不一致，该做法在项目里一贯如此，不是笔误：
 * 文章的表叫 articles 而地址是 /posts/<slug>；瞬息的表叫 moments、后台叫
 * /dashboard/moments，而前台地址是 /trice/<id>；随笔的表叫 essays、地址也是
 * /essays/<slug>，三者里只有随笔对得上。
 *
 * 写成 switch 而不是嵌套三元：三元写法在增加第三种目标时编译得过去，漏掉的分支会静默
 * 落进 else 并渲染出一条别人的地址；switch 少一个 case 就是 tsc 报错。
 */
export function commentTargetHref(target: CommentTarget): string {
  switch (target.kind) {
    case "article":
      return `/posts/${target.slug}`;
    case "book":
      return `/reading/books/${target.slug}`;
    case "essay":
      return `/essays/${target.slug}`;
    case "moment":
      return `/trice/${target.id}`;
  }
}

/**
 * 列表里显示的名字。
 *
 * 三种目标用三组不同的括号：《》是书的（文章），【】是札记的（随笔），「」是引的
 * （一段话）。用途不只是好看：审核列表里三种条目混在一起，三组字形的轮廓差得足够远
 * （圆角书名号、方正黑括号、直角引号），扫一眼即可分辨，不必读里面的字。
 *
 * 没有用 〈〉：该符号与 《》 是同一族书名号的内层，中文排版里表示书里的一篇，
 * 用在此处会把随笔读成文章的子项，正好是反的。
 */
export function commentTargetLabel(target: CommentTarget): string {
  switch (target.kind) {
    case "book":
    case "article":
      return `《${target.title}》`;
    case "essay":
      return `【${target.title}】`;
    case "moment":
      return `「${target.title}」`;
  }
}
