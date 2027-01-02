// 与 Manager 共用 Next 随附的 semver 规则，避免客户端引入服务端依赖。
import semver from "next/dist/compiled/semver";
export function newer(candidate: string, current: string) {
  return Boolean(
    semver.valid(candidate) &&
    semver.valid(current) &&
    semver.gt(candidate, current),
  );
}
export function acceptsCore(version: string, range: string) {
  return (
    !!range.trim() &&
    semver.satisfies(version, range, { includePrerelease: true })
  );
}

type InstalledVersion = { appId: string; version: string; source: string };
type Observation = InstalledVersion & { previous?: string; seenAt?: number };
export function observeVersions(
  prior: Map<string, Observation>,
  installed: InstalledVersion[],
  now: number,
) {
  const next = new Map<string, Observation>();
  for (const { appId, version, source } of installed) {
    const last = prior.get(appId);
    const record = { appId, version, source };
    if (!last || last.source !== source) next.set(appId, record);
    else if (newer(version, last.version))
      next.set(appId, { ...record, previous: last.version, seenAt: now });
    else if (
      version === last.version &&
      last.seenAt &&
      now - last.seenAt < 30 * 86400000
    )
      next.set(appId, last);
    else next.set(appId, record);
  }
  return next;
}
