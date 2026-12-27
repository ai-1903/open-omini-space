/**
 * 上传前，在浏览器里探出这个文件的尺寸与时长。
 *
 * ── 为什么不让服务端做 ──────────────────────────────────────────────────
 * 浏览器本来就知道：`<img>` 加载后能读 `naturalWidth/naturalHeight`，`<video>` 的元数据
 * 里带着 `videoWidth/videoHeight/duration`。服务端要做同一件事，得引一个图片头解析库
 * （还得为 mp4 的 moov box 再引一个），而那两样东西加起来，换来的信息与这里完全一样。
 *
 * ── 这些值是「建议值」 ──────────────────────────────────────────────────
 * 它们随表单提交，服务端照收 —— 因此**不能**当作可信数据用于任何判断。它们只进媒体表
 * 的展示字段（详情里那一行「尺寸」「时长」），不参与鉴权、不参与路径拼接、不参与任何
 * 逻辑分支。探不出来就是 null，界面显示「未知」，而不是让上传失败。
 *
 * 本模块只依赖 DOM，只能从客户端组件引入。
 */

export type MediaProbe = {
  width: number | null;
  height: number | null;
  /** 视频时长，秒。图片为 null。 */
  durationSeconds: number | null;
};

const UNKNOWN: MediaProbe = {
  width: null,
  height: null,
  durationSeconds: null,
};

/**
 * 探测一个文件。
 *
 * 任何一步失败都返回全 null 而不是抛错：探测是为了显示得更详细，不是为了把关。一个读
 * 不出尺寸的 PNG 照样该被传上去。
 */
export async function probeMediaFile(file: File): Promise<MediaProbe> {
  /*
    SVG 直接放弃。

    它没有「固有尺寸」这个概念 —— 文件里的 width/height 只是建议，真正决定它画多大的是
    被放进的那个容器。报一个数字出来只会误导：那张图在页头是 24px、在正文里可能是全宽。
  */
  if (file.type === "image/svg+xml") return UNKNOWN;

  if (file.type.startsWith("video/")) return probeVideo(file);
  if (file.type.startsWith("image/")) return probeImage(file);

  return UNKNOWN;
}

function probeImage(file: File): Promise<MediaProbe> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();

    const finish = (result: MediaProbe) => {
      URL.revokeObjectURL(url);
      resolve(result);
    };

    image.onload = () =>
      finish({
        width: image.naturalWidth || null,
        height: image.naturalHeight || null,
        durationSeconds: null,
      });

    image.onerror = () => finish(UNKNOWN);
    image.src = url;
  });
}

/**
 * 探测视频。
 *
 * ── 为什么要设 `preload = "metadata"` ───────────────────────────────────
 * 默认的 `preload="auto"` 会让浏览器开始下载整个文件 —— 一段 50 MB 的视频为了读一个
 * 时长而先被完整拉一遍，是白白浪费用户的流量。`metadata` 只取文件头，够读尺寸与时长。
 *
 * ── 为什么要手动触发 `load()` ───────────────────────────────────────────
 * 一个从未插入文档的 `<video>`，部分浏览器不会主动去加载元数据。显式调用 `load()`
 * 让这件事确定发生；而 `loadedmetadata` 一直不来时，超时兜底保证上传不会被卡住。
 */
function probeVideo(file: File): Promise<MediaProbe> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;

    const finish = (result: MediaProbe) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve(result);
    };

    // 元数据读不出来时不能让上传一直转圈 —— 五秒之后当作「未知」放行。
    const timer = window.setTimeout(() => finish(UNKNOWN), 5000);

    video.preload = "metadata";
    video.muted = true;

    video.onloadedmetadata = () =>
      finish({
        width: video.videoWidth || null,
        height: video.videoHeight || null,
        // 某些流式容器在元数据阶段报 `Infinity`，那不是一个能存进 real 列的值。
        durationSeconds: Number.isFinite(video.duration) ? video.duration : null,
      });

    video.onerror = () => finish(UNKNOWN);
    video.src = url;
    video.load();
  });
}

/**
 * 把探测结果塞进表单。
 *
 * 字段名与 `lib/validation/structured.ts` 里的常量一一对应。这里不 import 那个模块 ——
 * 它是给服务端与编辑器共用的表单字段名表，而这个文件只该被客户端引入，两边凑在一起会
 * 让依赖方向变得别扭。
 */
export function appendProbe(formData: FormData, probe: MediaProbe): FormData {
  if (probe.width !== null) formData.set("width", String(probe.width));
  if (probe.height !== null) formData.set("height", String(probe.height));
  if (probe.durationSeconds !== null) {
    formData.set("duration", String(probe.durationSeconds));
  }
  return formData;
}
