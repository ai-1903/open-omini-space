/**
 * 新文章上的「新」标记。
 *
 * 红色是写死的字面量，没有接主题的语义色。理由是它想说的就是「红」—— 一个由站主
 * 自定义成绿色或灰色的「危险色」，会让这个标记不再像一个提示。取的是 GitHub 那套
 * 配色里的红，与后台暴露域胶囊用的是同一个值。
 *
 * 尺寸刻意做得比正文小、比日期大：它要在扫视时跳出来，但不该比标题更响。
 */
export function NewBadge() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-full bg-[#cf222e] px-1.5 py-px text-[10px] font-medium leading-4 text-white">
      新
    </span>
  );
}
