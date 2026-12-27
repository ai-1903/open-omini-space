import type { Metadata } from "next";

import { ProfileVisibilityPanel } from "@/components/account/profile-visibility-panel";
import { AccountSignInGate } from "@/components/account/account-sign-in-gate";
import { getAccountProfile, getAccountViewer } from "@/lib/account/profile";

/**
 * 隐私。
 *
 * 眼下只有一样：主页列出哪些内容。两个开关属于显示偏好，不作访问控制 ——
 * 关闭之后内容本身仍然公开，只是不再列在主页上。
 */
export const metadata: Metadata = { title: "隐私 · 用户中心" };

export default async function UserCenterPrivacyPage() {
  const viewer = await getAccountViewer();

  if (viewer === null) return <AccountSignInGate />;

  const profile = await getAccountProfile(viewer.uid);

  if (!profile) return null;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">隐私</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          主页上列出哪些内容。关掉之后，内容本身仍然公开，只是不再列在主页上。
        </p>
      </header>

      <ProfileVisibilityPanel initial={profile.visibility} />
    </div>
  );
}
