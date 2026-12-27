import {
  buildDiscoveryDocument,
  toWireFormat,
} from "@/lib/identity/discovery";
import { resolveIssuer } from "@/lib/identity/issuer";
import { idpOffResponse, isIdpLive } from "@/lib/identity/mode";

export const dynamic = "force-dynamic";

/*
  OIDC 的发现文档（OpenID Connect Discovery 1.0 §3）。

  接入方通常第一步就拉它，然后按里面的地址去拼请求 —— 所以它是这个身份中心
  的「说明书」。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 文档内容**不在这个文件里** —— 它在 `lib/identity/discovery.ts`
  ══════════════════════════════════════════════════════════════════════════
  2026-09-12 抽出去的。原因是它现在有**两个读者**：

  1. 接入方 —— 就是这条路由，拉 JSON。
  2. 站长 —— 后台「端点信息」那一页，把它摆出来供人抄。

  两个读者看到的必须逐字一致。原文案是一个对象字面量写在这里，后台那页要显示
  只能再写一份 —— 而两份常量迟早会不一样：**改了一处之后，界面显示的和实际能用的
  就不一样了，同时没有任何东西会报错**。

  （这正是雪梨在控制台接口清单里给 `getDiscoveryDocument()` 写的那条警告。
  雪梨改的这一笔。）

  这个文件现在只剩三件事：解析 issuer、组装、按 RFC 的线格式发出去。
  「只声明已经实现的东西」那条规矩跟着文档一起搬到了新文件里。
*/

export async function GET(request: Request): Promise<Response> {
  /*
    身份中心没开（或本站是从站）时，**这里也 404**。

    ⚠️ 这一条不是顺手加的，它是「只声明已经实现的东西」那条规矩的直接推论：
    发现文档的作用是告诉接入方「这里有哪些端点」。身份中心关着的时候那些端点
    全部 404，此时**继续发布一份写着它们的文档**，就是声明了一套用不了的地址 ——
    接入方会照着它去请求，然后在某一步失败、报一句与根因无关的错。
  */
  if (!(await isIdpLive())) return idpOffResponse();

  const issuer = await resolveIssuer(request);

  return Response.json(toWireFormat(buildDiscoveryDocument(issuer)), {
    headers: { "cache-control": "public, max-age=300" },
  });
}
