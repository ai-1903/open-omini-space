import type { Metadata } from "next";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { consumeVerification } from "@/lib/email/verification";
import { markEmailVerified, setUserEmail } from "@/lib/services/users";

/**
 * 邮件里那个链接落到的地方。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 一个**服务端组件里的写操作**
 * ══════════════════════════════════════════════════════════════════════════
 * 页面渲染时改库不是常规做法（渲染会被预取、会被重放），这里之所以可以，是因为
 * **核销本身是幂等的**：令牌一次性，第二次进来只会得到「已经用过」。
 *
 * 也就是说：重放它不会办成两件事，最多让用户多看见一句「这枚链接已经用过了」。
 * 换成一个先 GET 再 POST 的两步流程可以避开这一点，代价是多一次点击 —— 而用户
 * 是从**邮件**里点进来的，他期待的就是「点完就好了」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三种用途，做完的事不一样
 * ══════════════════════════════════════════════════════════════════════════
 *   register   把邮箱标成已验证
 *   change     把**新地址**写进账号，并清掉旧的验证状态
 *   reset      **不在这里做**
 *
 * ⚠️ 三者共用「核销」那一步，但**不能共用「然后做什么」** —— 那是这一页里唯一按
 * 用途分支的地方，而分错了的表现是「换了邮箱但登录用的还是旧的」这种安静的错误。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  重置密码为什么不在这一页
 * ══════════════════════════════════════════════════════════════════════════
 * 这一页是**在 GET 的时候写库**的（下面那句 `consumeVerification`），而那是它能
 * 这么简单的原因：点一下就好了。
 *
 * 对注册与换邮箱两种用途，代价只是「邮件扫描器预取一下、用户多点一次」。**但对
 * 重置密码不行** —— 那枚令牌要带用户去一个重置密码的表单，而如果它在这一页就被
 * 核销掉，用户点开自己的邮件会看到「这个链接已经用过了」。那是这条链路上唯一会
 * 稳定复现的支持工单。
 *
 * 所以 reset 的信指向 `/reset-password`，那一页在 GET 时只渲染表单，令牌在用户
 * 提交新密码的那一刻才被核销。落在这一页的 reset 令牌只可能来自一封旧邮件或一个
 * 手工改过的地址 —— 下面那一支对它说清楚该去哪儿。
 */

export const metadata: Metadata = { title: "确认邮箱" };

/** 一句话的结果页。 */
function Outcome({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-md items-center px-4">
      <Card className="w-full">
        <CardContent className="space-y-4 py-10 text-center">
          <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
          <div className="flex justify-center pt-2">
            <Button nativeButton={false} render={<Link href="/" />}>
              返回首页
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const raw = params.token;
  const token = typeof raw === "string" ? raw : "";

  if (token === "") {
    return (
      <Outcome
        title="此链接不完整"
        description="邮件里的链接可能被截断了。请回到原邮件，完整地打开它。"
      />
    );
  }

  const consumed = await consumeVerification(token);

  if (!consumed.ok) {
    /*
      ⚠️ 「已经用过」「过期了」「认不出」要说成三句不同的话。

      合成一句「链接无效」的话，一个过期的人会反复点同一封邮件；而一个已经点过的人
      会以为没成功、再点一次。令牌是 32 字节随机的，区分它们不会给谁一条探测的口子。
    */
    const messages = {
      used: {
        title: "此链接已使用过",
        description: "每一次确认只能用一次。如果你需要再确认一次，请重新发送验证邮件。",
      },
      expired: {
        title: "此链接已过期",
        description: "确认链接 30 分钟内有效。请重新发送一封验证邮件。",
      },
      not_found: {
        title: "无法识别此链接",
        description: "它可能不属于本站，或者已经不能用了。",
      },
    } as const;

    const message = messages[consumed.reason];

    return <Outcome title={message.title} description={message.description} />;
  }

  if (consumed.purpose === "change") {
    const saved = await setUserEmail({
      userId: consumed.userId,
      email: consumed.email,
    });

    if (!saved.ok) {
      return (
        <Outcome
          title="此邮箱无法使用"
          description={`${saved.message}邮箱地址保持原样。`}
        />
      );
    }

    return (
      <Outcome
        title="邮箱已更换"
        description={`${consumed.email} 现在是你的邮箱地址。`}
      />
    );
  }

  /*
    ⚠️ reset 令牌走到这里只能说明一件事：用户手上那封信是旧的，或者地址被人改过。

    正常的那条路是 `/reset-password`（见文件头）。这里不去消费它指向的那个动作 ——
    这一页做不了「重置密码」，而核销已经在上面发生了。所以只说清楚该去哪儿。
  */
  if (consumed.purpose === "reset") {
    return (
      <Outcome
        title="请重新打开邮件里的链接"
        description="重置密码需要设置新密码。请在邮件中重新打开链接，即可进入重设密码的页面。"
      />
    );
  }

  await markEmailVerified(consumed.userId);

  return (
    <Outcome
      title="邮箱已确认"
      description={`${consumed.email} 已经确认属于你。`}
    />
  );
}
