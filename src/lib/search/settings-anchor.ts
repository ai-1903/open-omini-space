/**
 * 设置页分块容器的锚点 id。
 *
 * 形状有两个消费方：卡片容器上的 id（dashboard/settings-section-form.tsx）与搜索词条
 * 里的地址（lib/search/features.ts）。两处各拼一次会漂移，表现为搜到入口、点进去停在
 * 页首，而两处各自看都对。拼接规则收在此处。
 *
 * 单卡页未声明分块，blocksForSection 给出的兜底块 id 是空串。空串直接拼接会留下以
 * 连字符结尾的锚点，末尾改用分节 id 补位。
 */
export function settingsBlockAnchor(
  group: string,
  section: string,
  blockId: string,
): string {
  return `block-${group}-${section}-${blockId === "" ? section : blockId}`;
}
