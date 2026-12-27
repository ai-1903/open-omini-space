import "server-only";

/** Reading 书籍模块开关（桩实现固定关闭）。 */
export const READING_CORE_ENABLED = false;

export type PublicReadingShelf = {
  id: string;
  title: string;
  subtitle: string | null;
  items: unknown[];
};

export async function listIndexableBookPaths(
  limit: number,
): Promise<Array<{ path: string; lastModified: Date }>> {
  void limit;
  return [];
}

export async function listPublicReadingShelfOptions(): Promise<
  Array<{ id: string; name: string }>
> {
  return [];
}

export async function listPublicReadingShelves(options?: {
  shelfIds?: readonly string[];
  limit?: number;
}): Promise<{ shelves: PublicReadingShelf[] }> {
  void options;
  return { shelves: [] };
}
