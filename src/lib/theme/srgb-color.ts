/** 将已计算的 CSS 颜色转为图表和粒子引擎支持的 sRGB 十六进制值。 */
export function toSrgbHex(color: string): string {
  if (!CSS.supports("color", color)) throw new Error("无法解析 CSS 颜色");

  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;

  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) throw new Error("无法创建用于解析 CSS 颜色的画布");

  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);

  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;

  return (
    "#" +
    [red, green, blue]
      .map((channel) => channel.toString(16).padStart(2, "0"))
      .join("")
  );
}
