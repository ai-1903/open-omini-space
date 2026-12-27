export const HOMEPAGE_KEY = "appearance.homepage";

export type HomepageMode = "classic" | "page";
export type HomepageConfig = { mode: HomepageMode; pageId: string | null };

export const DEFAULT_HOMEPAGE: HomepageConfig = { mode: "classic", pageId: null };
