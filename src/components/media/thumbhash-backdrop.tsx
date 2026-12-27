import { thumbhashToDataUrl } from "@/lib/thumbhash";
import { cn } from "@/lib/utils";

/**
 * 占位的那一片颜色：图片还没到的时候铺在这里。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是「等」这件事的答案，所以必须**立刻**在
 * ══════════════════════════════════════════════════════════════════════════
 * 懒加载天生会留出一段空档：图要滚到才请求，而请求回来是几百毫秒之后。
 * 这一段里显示什么，决定了这套东西好不好看 —— 显示空白，读者看到的是「坏了」；
 * 显示这片颜色，读者看到的是「正在来」。
 *
 * 这里是**服务端组件**，解出来的图直接写进 HTML。代价是每一张多四五 KB，
 * 换来的是它**不需要 JS、不需要请求、不必等水合** —— 首帧就在。
 * 对这一类「空档期」的占位来说，那三点比那几 KB 重要得多。
 *
 * ⚠️ 不要为了省这点字节改成客户端解码：那样首帧是一片空白，等 JS 接上才填色，
 * 而这段空档恰恰是它唯一要覆盖的时间。
 *
 * 老照片没有这份哈希（它在那些照片之后才加），那时返回 `null`，
 * 由调用方退回骨架屏 —— 见 `components/perf/skeleton.tsx`。
 */
export function ThumbhashBackdrop({
  hash,
  className,
  children,
}: {
  hash: string | null;
  className?: string;
  children?: React.ReactNode;
}) {
  const source = thumbhashToDataUrl(hash);
  if (!source) return null;

  return (
    <div
      aria-hidden
      className={cn("bg-cover bg-center", className)}
      style={{ backgroundImage: `url(${source})` }}
    >
      {children}
    </div>
  );
}
