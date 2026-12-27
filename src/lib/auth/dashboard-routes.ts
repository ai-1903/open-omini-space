import { safeNextPath } from "./login-next";

export const ADMIN_LOGIN_PATH = "/dashboard/login";
export const ADMIN_EXPIRED_LOGIN_HREF = `${ADMIN_LOGIN_PATH}?session=expired`;
export const ADMIN_SESSION_STATUS_PATH = "/api/auth/admin-session";

export function dashboardReturnPath(raw: string | undefined): string {
  const safe = safeNextPath(raw);
  if (!safe) return "/dashboard";

  const url = new URL(safe, "https://dashboard.invalid");
  const path = url.pathname.replace(/\/+$/, "");
  if (!path.startsWith("/dashboard/") || path === ADMIN_LOGIN_PATH) {
    return "/dashboard";
  }
  return path + url.search + url.hash;
}

export function dashboardLoginHref(next: string): string {
  const target = dashboardReturnPath(next);
  return target === "/dashboard"
    ? ADMIN_LOGIN_PATH
    : `${ADMIN_LOGIN_PATH}?next=${encodeURIComponent(target)}`;
}
