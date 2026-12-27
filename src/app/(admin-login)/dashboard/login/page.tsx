import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";
import { connection } from "next/server";

import { AdminLogin } from "@/components/auth/admin-login";
import { getAppearance } from "@/lib/appearance";
import { requireDashboardEntry } from "@/lib/auth/dashboard-entry";
import { ADMIN_LOGIN_PATH, dashboardReturnPath } from "@/lib/auth/dashboard-routes";
import { hasWriteRole } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { resolveClientChallenge } from "@/lib/security/challenge-runner";
import { getSecurityPolicy } from "@/lib/security/policy";
import { noindexRobots } from "@/lib/seo/indexable";
import { requireInitialized } from "@/lib/auth/require-setup";
import { getPrimaryAdmin, toPublicUser } from "@/lib/services/users";
import { getBackground } from "@/lib/site-settings";
import { themeAppliesTo } from "@/lib/theme/presets";

export const metadata: Metadata = {
  title: "后台登录",
  robots: noindexRobots(),
};

export default async function DashboardLoginPage({
  searchParams,
}: PageProps<"/dashboard/login">) {
  await connection();
  await requireInitialized();
  await requireDashboardEntry(ADMIN_LOGIN_PATH);

  const { next } = await searchParams;
  const returnPath = dashboardReturnPath(typeof next === "string" ? next : undefined);
  const viewer = await getCurrentUser("admin");
  if (viewer) {
    if (!hasWriteRole(viewer.role)) forbidden();
    redirect(returnPath);
  }

  const [siteUser, admin, background, challenge, security, appearance] =
    await Promise.all([
      getCurrentUser("site"),
      getPrimaryAdmin(),
      getBackground(),
      resolveClientChallenge("auth.adminLogin"),
      getSecurityPolicy(),
      getAppearance(),
    ]);

  return (
    <>
      {themeAppliesTo(appearance.tint.presetId, "dashboard") ? null : (
        <span data-console-tint="off" hidden />
      )}
      <AdminLogin
        returnPath={returnPath}
        admin={admin ? toPublicUser(admin) : null}
        siteUser={siteUser ? toPublicUser(siteUser) : null}
        background={background}
        challenge={challenge}
        captchaEnabled={security.captchaEnabled}
      />
    </>
  );
}
