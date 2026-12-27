"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createUserAction,
  generatePasswordAction,
  updateUserAction,
} from "@/lib/actions/users";
import { ROLE_DESCRIPTIONS, ROLE_OPTIONS } from "@/lib/auth/role-labels";
import { changeUserUsernameAction } from "@/lib/actions/users";
import type { UserGender, UserRole } from "@/lib/db/schema";
import type { FieldErrors } from "@/lib/errors";
import {
  MAX_EMAIL_LENGTH,
  MAX_GENDER_CUSTOM_LENGTH,
  MAX_GITHUB_USERNAME_LENGTH,
  MAX_NICKNAME_LENGTH,
  MAX_SIGNATURE_TEXT_LENGTH,
  MAX_USERNAME_LENGTH,
  MAX_WEBSITE_NAME_LENGTH,
  MAX_WEBSITE_URL_LENGTH,
} from "@/lib/validation/auth";

/**
 * 新建用户与编辑用户**共用**的那张表单。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  站主 2026-09-12 明确要的是「一个通用组件，两个页面」
 * ══════════════════════════════════════════════════════════════════════════
 * 原话还有半句要紧的：「编辑**不要弹窗也不要跳转到新建用户的页面**（那样路由太奇怪了），
 * 跳转到用户管理的**子页面**里的『编辑用户』独立页面」。
 *
 * 所以形状是：
 *
 *   /dashboard/users/new                  → `<UserForm mode="create" />`
 *   /dashboard/users/manage/<uid>/edit    → `<UserForm mode="edit" … />`
 *
 * 两个页面各自是一条真实路由（可收藏、可后退、刷新不丢），表单本身一份。
 *
 * ── 两处**不同**，都是有意留的 ──────────────────────────────────────────
 *
 * | | 新建 | 编辑 |
 * |---|---|---|
 * | 用户名 | 可填 | **只读** —— 见下 |
 * | 初始口令 | 有一个字段（可随机生成） | **没有** —— 口令走「重置密码」那件事 |
 *
 * ⚠️ **用户名在编辑页不可改**：它不只是个显示名，`findUserByLogin()` 拿它（和邮箱）
 * 当登录标识。允许在这里改，等于把「改个昵称」和「换一个登录凭据」做成同一个动作 ——
 * 而后者要通知本人、要考虑旧名被别人抢注。那是另一个功能，不是这张表单的一个字段。
 *
 * ⚠️ **口令不在编辑页里**，尽管它在新建页里。理由：重置口令是一次**单独的动作**
 * （它要弹确认、要展示只出现一次的随机串、还要能手动指定），塞进这张「改资料」的
 * 表单里会变成「保存一下顺便把密码也换了」—— 而那个人可能根本没打算改。编辑页的
 * 凭据区那三个按钮是它该在的地方。
 */

export type UserFormProps =
  | { mode: "create" }
  | {
      mode: "edit";
      userId: string;
      initial: {
        username: string;
        email: string;
        nickname: string;
        role: UserRole;
        /**
         * 上一次改 iCerya ID 的时刻。`null` = 从没改过。
         *
         * 这一页**不拿它判能不能改** —— 管理员那条路径不受 12 个月的限制。
         * 它只用来显示一句「这个人上一次改名是什么时候」，那对判断「他是不是
         * 自己改过」有用。
         */
        usernameChangedAt: Date | null;
        signature: string | null;
        gender: UserGender;
        genderCustom: string | null;
        websiteName: string | null;
        websiteUrl: string | null;
        githubUsername: string | null;
        discordId: string | null;
      };
    };

export function UserForm(props: UserFormProps) {
  const toast = useToast();
  const router = useRouter();

  const initial = props.mode === "edit" ? props.initial : null;

  const [username, setUsername] = React.useState(initial?.username ?? "");
  const [email, setEmail] = React.useState(initial?.email ?? "");
  const [nickname, setNickname] = React.useState(initial?.nickname ?? "");
  const [role, setRole] = React.useState<UserRole>(initial?.role ?? "user");
  const [password, setPassword] = React.useState("");

  /*
    公开档案那七项。

    ⚠️ 全部用**字符串**，`null` 在初始化时归一成空串。表单里没填的框读出来就是
    空串，而服务层要的也正是空串（它负责归一成 NULL）。在界面上先转一次的话，
    「没填」与「清空」会变成两个不同的值在界面上流来流去。
  */
  const [signature, setSignature] = React.useState(initial?.signature ?? "");
  const [gender, setGender] = React.useState<string>(initial?.gender ?? "undisclosed");
  const [genderCustom, setGenderCustom] = React.useState(initial?.genderCustom ?? "");
  const [websiteName, setWebsiteName] = React.useState(initial?.websiteName ?? "");
  const [websiteUrl, setWebsiteUrl] = React.useState(initial?.websiteUrl ?? "");
  const [githubUsername, setGithubUsername] = React.useState(initial?.githubUsername ?? "");
  const [discordId, setDiscordId] = React.useState(initial?.discordId ?? "");

  /*
    iCerya ID 的改名走**另一条路**，所以它有自己的状态。

    与上面那七项不同：那七项跟着「保存」一起提交，而改名是一次单独的确认。
    见 `changeUserUsernameAction` 上那段关于「为什么是两个动作」。
  */
  const [renaming, setRenaming] = React.useState(false);
  const [nextUsername, setNextUsername] = React.useState("");

  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const [pending, setPending] = React.useState(false);
  const [rolling, setRolling] = React.useState(false);

  const roleHint = ROLE_DESCRIPTIONS[role];

  /**
   * 摇一个随机口令填进输入框。
   *
   * ⚠️ 它**必须问服务端要**（`generatePasswordAction`），不能在这里用
   * `Math.random()` 自己拼一个：那样随机口令就有了两份实现，而它们迟早会在
   * 字符表上分叉 —— 更要紧的是，浏览器里那个版本很容易写成 `Math.random()`，
   * 而它不是密码学随机的。理由详见 `lib/auth/reset-password.ts`。
   */
  async function rollPassword() {
    setRolling(true);
    try {
      const result = await generatePasswordAction();

      if (!result.ok) {
        toast.error("生成失败", result.message);
        return;
      }

      setPassword(result.data);
      // 上一次的「密码太短」之类还挂在屏幕上，摇出一个新的之后它就不作数了。
      setFieldErrors((previous) => ({ ...previous, password: [] }));
    } finally {
      setRolling(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();

    setPending(true);
    setFieldErrors({});

    try {
      const result =
        props.mode === "create"
          ? await createUserAction({ username, email, nickname, password, role })
          : await updateUserAction({
              userId: props.userId,
              nickname,
              email,
              role,
              details: {
                signature,
                gender,
                genderCustom,
                websiteName,
                websiteUrl,
                githubUsername,
                discordId,
              },
            });

      if (!result.ok) {
        setFieldErrors(result.fieldErrors ?? {});
        toast.error(props.mode === "create" ? "创建失败" : "保存失败", result.message);
        return;
      }

      if (props.mode === "create") {
        toast.success(`已创建 ${result.data.nickname}`);
        /*
          建完去列表页，而不是留在这张空表单上。

          `refresh()` 也要调一次：App Router 的客户端缓存会记住 `/dashboard/users/manage`
          上一次的 RSC 载荷，不刷新的话跳过去看到的还是**没有这个人**的旧列表。
        */
        router.push("/dashboard/users/manage");
        router.refresh();
        return;
      }

      toast.success("已保存");
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  /**
   * 改 iCerya ID —— 单独一次提交，不跟着「保存」走。
   *
   * ⚠️ 成功之后要把它写回 `username` 那个 state，否则界面上的只读框还会显示旧名字，
   * 而用户会以为没改成。
   */
  async function renameUsername() {
    if (props.mode !== "edit") return;

    setPending(true);
    setFieldErrors({});

    try {
      const result = await changeUserUsernameAction({
        userId: props.userId,
        username: nextUsername,
      });

      if (!result.ok) {
        setFieldErrors(result.fieldErrors ?? {});
        toast.error("修改失败", result.message);
        return;
      }

      setUsername(result.data.username);
      setRenaming(false);
      toast.success("iCerya ID 已修改");
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  const errorFor = (field: string) => fieldErrors[field]?.[0];

  return (
    <form onSubmit={submit} className="space-y-6">
      <Card>
        <CardContent className="space-y-6">
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="user-username">用户名</Label>
              {props.mode === "edit" ? (
                <>
                  {/*
                    只读用 `readOnly` 而不是 `disabled`：disabled 的输入框**不参与
                    表单提交、也拿不到焦点**，键盘用户没法选中它去复制。readOnly 两者都保留。
                  */}
                  <Input
                    id="user-username"
                    value={username}
                    readOnly
                    className="text-muted-foreground"
                  />
                  <p className="text-xs text-muted-foreground">
                    登录时使用的账号标识，全站唯一、不区分大小写。
                    {/*
                      ⚠️ 这里**不再写「不可修改」**（2026-09-18 合并时定的）：
                      上一版那句是改名那条路出现之前写的，而改名现在走得是下面
                      那个单独的确认（`renaming`）—— 再说「不可修改」就不准了。
                    */}
                  </p>
                  {/*
                    iCerya ID 的改名是一个**单独的确认**，不跟着「保存」一起走。

                    理由是它改的是登录凭据而不是资料上的一个字段。这条路径不受
                    12 个月的限制（它是「注册时打错一个字母」的出口），而那条判据
                    塞进一个会一起提交的字段里就没有地方待了。
                  */}
                  {renaming ? (
                    <div className="bg-card space-y-2 rounded-md border border-border/60 p-3">
                      <Label htmlFor="user-username-new">新的 iCerya ID</Label>
                      <Input
                        id="user-username-new"
                        value={nextUsername}
                        onChange={(event) => setNextUsername(event.target.value)}
                        maxLength={MAX_USERNAME_LENGTH}
                        autoComplete="off"
                        spellCheck={false}
                        aria-invalid={errorFor("username") ? true : undefined}
                      />
                      <FieldError message={errorFor("username")} />
                      <p className="text-xs text-muted-foreground">
                        修改后，此前的 iCerya ID 立即失效，不能再用于登录。
                      </p>
                      <div className="flex gap-2">
                        <Button type="button" size="sm" disabled={pending} onClick={renameUsername}>
                          确认修改
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => {
                            setRenaming(false);
                            setNextUsername("");
                            setFieldErrors({});
                          }}
                        >
                          取消
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() => {
                        setNextUsername(username);
                        setRenaming(true);
                      }}
                    >
                      修改 iCerya ID
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <Input
                    id="user-username"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    maxLength={MAX_USERNAME_LENGTH}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={errorFor("username") ? true : undefined}
                  />
                  <FieldError message={errorFor("username")} />
                </>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="user-nickname">昵称</Label>
              <Input
                id="user-nickname"
                value={nickname}
                onChange={(event) => setNickname(event.target.value)}
                maxLength={MAX_NICKNAME_LENGTH}
                aria-invalid={errorFor("nickname") ? true : undefined}
              />
              <FieldError message={errorFor("nickname")} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="user-email">邮箱</Label>
              <Input
                id="user-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                maxLength={MAX_EMAIL_LENGTH}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={errorFor("email") ? true : undefined}
              />
              <FieldError message={errorFor("email")} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="user-role">角色</Label>
              <Select
                value={role}
                onValueChange={(next) => setRole((next ?? "user") as UserRole)}
                /*
                  `items` 是收起态显示中文标签的必要条件：Base UI 从已渲染的
                  `SelectItem` 上取标签，而弹出层要打开才挂载。少了它，触发器会
                  退回打印原始值（"editor"）。
                */
                items={ROLE_OPTIONS.map(({ value, label }) => ({ value, label }))}
              >
                <SelectTrigger id="user-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {/*
                角色说明跟着选择走。提到管理员时那一句必须说出口 —— 它是这张表单上
                唯一一个会把「能改整个站点」交出去的动作。
              */}
              {roleHint ? (
                <p className="text-xs text-muted-foreground">{roleHint}</p>
              ) : null}
              <FieldError message={errorFor("role")} />
            </div>
          </div>

          {props.mode === "create" ? (
            <div className="space-y-2">
              <Label htmlFor="user-password">初始密码</Label>
              <div className="flex gap-2">
                {/*
                  `type="text"` 是**故意**的：这串密码要念给本人、抄到纸上，
                  而管理员看不见它就没法完成这件事。它是刚生成的、还没有第二个人
                  知道，此刻的肩窥风险远小于「看不见所以抄错一位」。
                */}
                <Input
                  id="user-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  spellCheck={false}
                  className="font-mono"
                  aria-invalid={errorFor("password") ? true : undefined}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={rolling}
                  onClick={() => void rollPassword()}
                >
                  随机生成
                </Button>
                {password ? (
                  <CopyButton value={password} label="复制初始密码" withText />
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                此密码仅显示一次，请记录后交给本人。
              </p>
              <FieldError message={errorFor("password")} />
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/*
        ⚠️ 这一张卡只在编辑时出现。

        新建一个账号时填签名与个人网站是说不通的 —— 那些是**这个人自己**的资料，
        而且他还没登录过。管理员的建号页要的是「把账号建出来」，那几项留给他自己
        去用户中心填。
      */}
      {props.mode === "edit" ? (
        <Card>
          <CardContent className="space-y-6">
            <div>
              <h2 className="text-sm font-medium">公开档案</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                以下内容将显示在该账号的公开主页上。
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="user-signature">个人签名</Label>
              <Textarea
                id="user-signature"
                value={signature}
                onChange={(event) => setSignature(event.target.value)}
                maxLength={MAX_SIGNATURE_TEXT_LENGTH}
                rows={2}
                aria-invalid={errorFor("signature") ? true : undefined}
              />
              <p className="text-xs text-muted-foreground">
                最多 {MAX_SIGNATURE_TEXT_LENGTH} 个字符。
              </p>
              <FieldError message={errorFor("signature")} />
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="user-gender">性别</Label>
                <Select
                  value={gender}
                  onValueChange={(next) => setGender(next ?? "undisclosed")}
                  items={GENDER_OPTIONS}
                >
                  <SelectTrigger id="user-gender">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GENDER_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError message={errorFor("gender")} />
              </div>

              {/*
                自定义那一段只在选中「自我性别认同」时出现。

                ⚠️ 服务端也会判这一条（选了没写、没选却写了都拒），这里藏起来只是
                为了少一个没意义的输入框 —— 两道都要有，因为界面能被绕过去。
              */}
              {gender === "self_described" ? (
                <div className="space-y-2">
                  <Label htmlFor="user-gender-custom">自己的说法</Label>
                  <Input
                    id="user-gender-custom"
                    value={genderCustom}
                    onChange={(event) => setGenderCustom(event.target.value)}
                    maxLength={MAX_GENDER_CUSTOM_LENGTH}
                    aria-invalid={errorFor("genderCustom") ? true : undefined}
                  />
                  <p className="text-xs text-muted-foreground">
                    最多 {MAX_GENDER_CUSTOM_LENGTH} 个字符。
                  </p>
                  <FieldError message={errorFor("genderCustom")} />
                </div>
              ) : null}
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="user-website-name">网站名称</Label>
                <Input
                  id="user-website-name"
                  value={websiteName}
                  onChange={(event) => setWebsiteName(event.target.value)}
                  maxLength={MAX_WEBSITE_NAME_LENGTH}
                  aria-invalid={errorFor("websiteName") ? true : undefined}
                />
                <p className="text-xs text-muted-foreground">
                  显示在公开主页的链接文字中。
                </p>
                <FieldError message={errorFor("websiteName")} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="user-website-url">网址</Label>
                <Input
                  id="user-website-url"
                  value={websiteUrl}
                  onChange={(event) => setWebsiteUrl(event.target.value)}
                  maxLength={MAX_WEBSITE_URL_LENGTH}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={errorFor("websiteUrl") ? true : undefined}
                />
                <p className="text-xs text-muted-foreground">
                  以 https:// 或 http:// 开头的完整网址。与网站名称需要一起填写。
                </p>
                <FieldError message={errorFor("websiteUrl")} />
              </div>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="user-github">GitHub 用户名</Label>
                <Input
                  id="user-github"
                  value={githubUsername}
                  onChange={(event) => setGithubUsername(event.target.value)}
                  maxLength={MAX_GITHUB_USERNAME_LENGTH}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={errorFor("githubUsername") ? true : undefined}
                />
                <p className="text-xs text-muted-foreground">
                  填写后，公开主页会链接到 github.com 上的对应页面。
                </p>
                <FieldError message={errorFor("githubUsername")} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="user-discord">Discord ID</Label>
                <Input
                  id="user-discord"
                  value={discordId}
                  onChange={(event) => setDiscordId(event.target.value)}
                  inputMode="numeric"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={errorFor("discordId") ? true : undefined}
                />
                <p className="text-xs text-muted-foreground">
                  该账号的 Discord 用户 ID，一串 17 至 20 位的数字。
                </p>
                <FieldError message={errorFor("discordId")} />
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex items-center gap-2">
        <Button type="submit" disabled={pending}>
          {props.mode === "create" ? "创建用户" : "保存修改"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={() => router.back()}
        >
          取消
        </Button>
      </div>
    </form>
  );
}

/**
 * 性别的四档。
 *
 * ⚠️ 取值必须与 `validation/auth.ts` 的 `USER_GENDERS` 逐字一致 —— 它是服务端校验
 * 用的那一份。这里抄一遍而不是 import 那两个数组，是因为这一份要的是**中文标签**，
 * 而那个数组是给 zod 用的。漂移由 `check:data` 之外的一条人工判据拦：改了一处要
 * 记得改另一处，而症状是「选了一个服务端拒掉的档」。
 *
 * 「保密」放在第三而不是最后，是因为它的使用频率高于「自我性别认同」—— 下拉框里
 * 靠前的位置更容易被点到。
 */
const GENDER_OPTIONS = [
  { value: "male", label: "男" },
  { value: "female", label: "女" },
  { value: "undisclosed", label: "保密" },
  { value: "self_described", label: "自我性别认同" },
] as const;

/**
 * 一个字段的错误提示。
 *
 * 没有错误时渲染 `null`，而不是渲染一个空占位 —— 空占位会在每张表单里留下若干
 * 看不见的间距，让「有错」与「没错」的行高不一样。
 */
function FieldError({ message }: { message?: string }) {
  if (!message) return null;

  return (
    <p className="text-xs text-destructive" role="alert">
      {message}
    </p>
  );
}
