import "server-only";

import { APP_BUILD_ID, APP_VERSION } from "@/lib/version";

import { describeDeployment, readSlotMeta } from "./release";

export async function runningRelease(): Promise<{
  version: string;
  build: number;
  builtIn: boolean;
}> {
  const deployment = await describeDeployment();
  const meta = deployment.current === null ? null : await readSlotMeta(deployment.current);

  if (meta !== null) {
    return { version: meta.version, build: meta.build, builtIn: false };
  }

  const build = Number.parseInt(APP_BUILD_ID, 10);

  return {
    version: APP_VERSION,
    build: Number.isFinite(build) ? build : 0,
    builtIn: true,
  };
}

/** 社区版通过部署流程更新。 */
export async function checkForUpdates() {
  return { status: "disabled", packages: [], latest: null } as const;
}

export async function checkUpdatesIfStale(): Promise<void> {}
