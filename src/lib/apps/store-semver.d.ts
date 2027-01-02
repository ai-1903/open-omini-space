declare module "next/dist/compiled/semver" {
  export function valid(version: string): string | null;
  export function gt(candidate: string, current: string): boolean;
  export function satisfies(
    version: string,
    range: string,
    options: { includePrerelease: boolean },
  ): boolean;
}
