/**
 * 行为日志里那一格「详情」。
 *
 * 身份中心的审计日志与「设置 - 隐私与安全性」的系统日志共用它 —— 两页看的是同一张
 * 表的同一列，各写一份的话，改了一处另一处不会跟着变，而那种不一致读起来像两个功能。
 *
 * ── 为什么是原样 JSON，不是展开成字段 ────────────────────────────────────
 * `metadata` 在库里**永不索引**（见 `schema.ts` 该列注释），它是给人看的细节，不是
 * 一份有约定的结构。按事件类型逐个展开，等于给十几种事件各维护一份字段说明 ——
 * 而新的元数据键会继续加，说明会先过期。
 *
 * 截断而不是换行：一条事件的元数据可以很长（正文摘要、恢复码个数、策略快照），
 * 展开会把这一行撑成整屏，而列表的用途是**扫时间线**。要看全的，导出 JSON 那一份有
 * 完整内容。
 */
export function EventMetadataCell({
  metadata,
}: {
  metadata: Record<string, unknown> | null;
}) {
  if (metadata === null || Object.keys(metadata).length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }

  return (
    <code className="block max-w-80 truncate font-mono text-[11px] text-muted-foreground">
      {JSON.stringify(metadata)}
    </code>
  );
}
