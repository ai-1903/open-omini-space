import type { CSSProperties, ReactNode } from "react";

import { OutboundAnchor } from "@/components/site/outbound-anchor";
import { cn } from "@/lib/utils";

import {
  newBlockId,
  newItemId,
  PAGE_CTA_MASKS,
  PAGE_CTA_STYLES,
  PAGE_CTA_TEXTURES,
  type PageCtaBlock,
  type PageCtaButton,
  type PageCtaColor,
  type PageCtaCustom,
  type PageCtaFontWeight,
  type PageCtaMask,
  type PageCtaStyle,
  type PageCtaTextSize,
} from "./contract";
import {
  CTA_BUTTON_SIZE_CLASSES,
  CTA_FONT_WEIGHT_CLASSES,
  CTA_PRESET_COLORS,
  CTA_SUBTITLE_SIZE_CLASSES,
  CTA_TITLE_SIZE_CLASSES,
  clampNumber,
  defaultCtaCustom,
  resolveCtaColor,
  safeCtaHref,
} from "./cta-style";
import { CtaTextureLayer } from "./cta-textures";

/**
 * 号召行动块：标题、说明与一到三个按钮，六种预设风格加自定义。
 *
 * 预设风格的固定配色集中在 cta-style.ts；自定义风格的每个
 * 颜色项由 cta-style.ts 解析成 light-dark()，因此同一份 DOM 在两种主题下呈现
 * 各自的色值，不需要渲染两遍。
 *
 * 本模块不写 "use client"：前台在服务端渲染。引用导出按钮由 OutboundAnchor 负责
 * 外链判定与 rel；纹理层由 cta-textures.tsx 按需加载。
 */

export const TYPE = "cta" as const;

export function emptyBlock(): PageCtaBlock {
  return {
    id: newBlockId(),
    type: TYPE,
    style: "corona",
    title: "",
    description: "",
    buttons: [
      { id: newItemId(), label: "", href: "", variant: "primary" },
    ],
    custom: defaultCtaCustom(),
  };
}

/* 形状解析 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isMember<T extends string>(
  value: unknown,
  members: readonly T[],
): value is T {
  return typeof value === "string" && (members as readonly string[]).includes(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseColor(value: unknown): PageCtaColor | null {
  if (!isRecord(value)) return null;
  if (typeof value.useDefault !== "boolean") return null;
  if (typeof value.light !== "string" || typeof value.dark !== "string") {
    return null;
  }

  return {
    useDefault: value.useDefault,
    light: value.light.trim(),
    dark: value.dark.trim(),
  };
}

function parseTextSize(value: unknown): PageCtaTextSize | null {
  return value === "sm" || value === "md" || value === "lg" ? value : null;
}

function parseFontWeight(value: unknown): PageCtaFontWeight | null {
  return value === "normal" || value === "medium" || value === "semibold"
    ? value
    : null;
}

function parseCustom(value: unknown): PageCtaCustom | null {
  if (!isRecord(value)) return null;

  const border = value.border;
  const background = value.background;
  const title = value.title;
  const subtitle = value.subtitle;
  const button = value.button;

  if (
    !isRecord(border) ||
    !isRecord(background) ||
    !isRecord(title) ||
    !isRecord(subtitle) ||
    !isRecord(button)
  ) {
    return null;
  }

  const borderColor = parseColor(border.color);
  const backgroundColor = parseColor(background.color);
  const textureColor = parseColor(background.textureColor);
  const titleColor = parseColor(title.color);
  const subtitleColor = parseColor(subtitle.color);
  const buttonBorderColor = parseColor(button.borderColor);
  const buttonBackground = parseColor(button.background);
  const buttonTextColor = parseColor(button.textColor);

  if (
    borderColor === null ||
    backgroundColor === null ||
    textureColor === null ||
    titleColor === null ||
    subtitleColor === null ||
    buttonBorderColor === null ||
    buttonBackground === null ||
    buttonTextColor === null
  ) {
    return null;
  }

  const titleSize = parseTextSize(title.size);
  const titleWeight = parseFontWeight(title.weight);
  const subtitleSize = parseTextSize(subtitle.size);
  const subtitleWeight = parseFontWeight(subtitle.weight);
  const buttonSize = parseTextSize(button.size);
  const buttonWeight = parseFontWeight(button.weight);

  if (
    titleSize === null ||
    titleWeight === null ||
    subtitleSize === null ||
    subtitleWeight === null ||
    buttonSize === null ||
    buttonWeight === null
  ) {
    return null;
  }

  if (!isMember(background.mask, PAGE_CTA_MASKS)) return null;
  if (!isMember(background.texture, PAGE_CTA_TEXTURES)) return null;
  if (typeof background.image !== "string") return null;

  if (
    !isFiniteNumber(border.width) ||
    !isFiniteNumber(border.radius) ||
    !isFiniteNumber(background.imageOpacity) ||
    !isFiniteNumber(background.imageBlur) ||
    !isFiniteNumber(background.imageSaturation) ||
    !isFiniteNumber(background.textureOpacity) ||
    !isFiniteNumber(button.borderWidth) ||
    !isFiniteNumber(button.radius)
  ) {
    return null;
  }

  return {
    border: {
      width: border.width,
      radius: border.radius,
      color: borderColor,
    },
    background: {
      color: backgroundColor,
      image: background.image,
      imageOpacity: background.imageOpacity,
      imageBlur: background.imageBlur,
      imageSaturation: background.imageSaturation,
      mask: background.mask,
      texture: background.texture,
      textureColor,
      textureOpacity: background.textureOpacity,
    },
    title: { color: titleColor, size: titleSize, weight: titleWeight },
    subtitle: {
      color: subtitleColor,
      size: subtitleSize,
      weight: subtitleWeight,
    },
    button: {
      borderColor: buttonBorderColor,
      background: buttonBackground,
      textColor: buttonTextColor,
      borderWidth: button.borderWidth,
      radius: button.radius,
      size: buttonSize,
      weight: buttonWeight,
    },
  };
}

function parseButton(value: unknown): PageCtaButton | null {
  if (!isRecord(value)) return null;
  if (!isIdentifier(value.id)) return null;
  if (typeof value.label !== "string" || typeof value.href !== "string") {
    return null;
  }
  if (value.variant !== "primary" && value.variant !== "secondary") {
    return null;
  }

  return {
    id: value.id.trim(),
    label: value.label,
    href: value.href.trim(),
    variant: value.variant,
  };
}

/** 只判形状与枚举，长度、数值区间与链接协议由 values.ts 统一校验。 */
export function parseBlock(value: unknown): PageCtaBlock | null {
  if (!isRecord(value)) return null;
  if (value.type !== TYPE) return null;
  if (!isIdentifier(value.id)) return null;
  if (!isMember(value.style, PAGE_CTA_STYLES)) return null;
  if (typeof value.title !== "string" || typeof value.description !== "string") {
    return null;
  }
  if (!Array.isArray(value.buttons)) return null;

  const buttons: PageCtaButton[] = [];

  for (const raw of value.buttons) {
    const button = parseButton(raw);
    if (button === null) return null;
    buttons.push(button);
  }

  const custom = parseCustom(value.custom);
  if (custom === null) return null;

  return {
    id: value.id.trim(),
    type: TYPE,
    style: value.style,
    title: value.title,
    description: value.description,
    buttons,
    custom,
  };
}

/* 共用呈现 */

const BUTTON_BASE_CLASS =
  "inline-flex items-center justify-center font-medium whitespace-nowrap transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current";

type CtaButtonTokens = {
  background: string;
  color: string;
  border?: string;
};

type CtaButtonPalette = {
  primary: CtaButtonTokens;
  secondary: CtaButtonTokens;
};

type UsableButton = PageCtaButton & { href: string };

/**
 * 可呈现的按钮：有文字、且链接通过白名单。
 *
 * 只填文字未填链接的按钮不呈现 —— 对访客而言是一个按不动的按钮。编辑时该行
 * 会在编辑器里提示补链接。
 */
function usableButtons(buttons: readonly PageCtaButton[]): UsableButton[] {
  const usable: UsableButton[] = [];

  for (const button of buttons) {
    const label = button.label.trim();
    if (label === "") continue;

    const href = safeCtaHref(button.href);
    if (href === null) continue;

    usable.push({ ...button, label, href });
  }

  return usable;
}

function CtaContent({
  title,
  description,
  titleClassName,
  titleStyle,
  descriptionClassName,
  descriptionStyle,
  children,
}: {
  title: string;
  description: string;
  titleClassName: string;
  titleStyle?: CSSProperties;
  descriptionClassName: string;
  descriptionStyle?: CSSProperties;
  children?: ReactNode;
}) {
  const hasTitle = title.trim() !== "";
  const hasDescription = description.trim() !== "";

  return (
    <div className="relative z-10 mx-auto flex w-full max-w-2xl flex-col items-center px-6 py-12 text-center sm:px-10 sm:py-16">
      {hasTitle ? (
        <h2 className={titleClassName} style={titleStyle}>
          {title}
        </h2>
      ) : null}
      {hasDescription ? (
        <p className={cn("mt-3 max-w-xl", descriptionClassName)} style={descriptionStyle}>
          {description}
        </p>
      ) : null}
      {children}
    </div>
  );
}

function CtaButtonRow({
  buttons,
  palette,
}: {
  buttons: readonly PageCtaButton[];
  palette: CtaButtonPalette;
}) {
  const usable = usableButtons(buttons);

  if (usable.length === 0) return null;

  return (
    <div className="relative z-10 mt-7 flex w-full flex-wrap items-center justify-center gap-3">
      {usable.map((button) => {
        const tokens =
          button.variant === "primary" ? palette.primary : palette.secondary;

        return (
          <OutboundAnchor
            key={button.id}
            href={button.href}
            className={cn(BUTTON_BASE_CLASS, "h-11 rounded-full px-6 text-sm")}
            style={{
              backgroundColor: tokens.background,
              color: tokens.color,
              border: tokens.border,
            }}
          >
            {button.label}
          </OutboundAnchor>
        );
      })}
    </div>
  );
}

const PRESET_TITLE_CLASS =
  "text-[26px] leading-[1.35] font-semibold text-balance sm:text-[30px]";
const PRESET_DESCRIPTION_CLASS = "text-[15px] leading-relaxed";

/* 预设风格 */

/** 日冕：暖色块与日晕，去描边。 */
function CoronaBlock({ block }: { block: PageCtaBlock }) {
  const colors = CTA_PRESET_COLORS.corona;

  return (
    <section
      className="relative overflow-hidden rounded-[28px]"
      style={{ background: colors.background }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -top-20 left-1/2 size-64 -translate-x-1/2 rounded-full"
        style={{
          background: colors.halo,
        }}
      />

      <CtaContent
        title={block.title}
        description={block.description}
        titleClassName={PRESET_TITLE_CLASS}
        titleStyle={{ color: colors.title }}
        descriptionClassName={PRESET_DESCRIPTION_CLASS}
        descriptionStyle={{ color: colors.description }}
      >
        <CtaButtonRow
          buttons={block.buttons}
          palette={colors.buttons}
        />
      </CtaContent>
    </section>
  );
}

/** 潮汐：深海渐变与波纹。 */
function TidalBlock({ block }: { block: PageCtaBlock }) {
  const colors = CTA_PRESET_COLORS.tidal;

  return (
    <section
      className="relative overflow-hidden rounded-[28px]"
      style={{ background: colors.background }}
    >
      <svg
        aria-hidden
        viewBox="0 0 600 120"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-24 w-full opacity-60"
      >
        <path
          d="M0,72 C100,42 180,96 300,72 C420,48 500,92 600,62 L600,120 L0,120 Z"
          fill={colors.waveFill}
        />
        <path
          d="M0,92 C120,66 200,106 320,86 C440,66 520,100 600,80"
          fill="none"
          stroke={colors.waveStroke}
          strokeWidth="1.4"
        />
      </svg>

      <CtaContent
        title={block.title}
        description={block.description}
        titleClassName={PRESET_TITLE_CLASS}
        titleStyle={{ color: colors.title }}
        descriptionClassName={PRESET_DESCRIPTION_CLASS}
        descriptionStyle={{ color: colors.description }}
      >
        <CtaButtonRow
          buttons={block.buttons}
          palette={colors.buttons}
        />
      </CtaContent>
    </section>
  );
}

/** 环带：深空与同心环带。 */
function RingBlock({ block }: { block: PageCtaBlock }) {
  const colors = CTA_PRESET_COLORS.ring;

  return (
    <section
      className="relative overflow-hidden rounded-[28px]"
      style={{ background: colors.background }}
    >
      <div aria-hidden className="pointer-events-none absolute inset-0">
        {[
          { width: 560, height: 190, opacity: 0.3, rotate: -18 },
          { width: 780, height: 250, opacity: 0.18, rotate: -18 },
          { width: 400, height: 140, opacity: 0.42, rotate: -18 },
        ].map((ring) => (
          <span
            key={ring.width}
            className="absolute top-1/2 left-1/2 rounded-[50%] border"
            style={{
              width: ring.width,
              height: ring.height,
              borderColor: colors.ringColor,
              opacity: ring.opacity,
              transform:
                "translate(-50%, -50%) rotate(" + ring.rotate + "deg)",
            }}
          />
        ))}
      </div>

      <CtaContent
        title={block.title}
        description={block.description}
        titleClassName={PRESET_TITLE_CLASS}
        titleStyle={{ color: colors.title }}
        descriptionClassName={PRESET_DESCRIPTION_CLASS}
        descriptionStyle={{ color: colors.description }}
      >
        <CtaButtonRow
          buttons={block.buttons}
          palette={colors.buttons}
        />
      </CtaContent>
    </section>
  );
}

/** 极光：三色渐变描边、渐变标题与空心按钮。 */
function AuroraBlock({ block }: { block: PageCtaBlock }) {
  const gradient = CTA_PRESET_COLORS.aurora.background;
  const usable = usableButtons(block.buttons);

  return (
    <section
      className="relative overflow-hidden rounded-[28px] p-[1.5px]"
      style={{ background: gradient }}
    >
      <div
        className="relative overflow-hidden rounded-[26.5px]"
        style={{ backgroundColor: "var(--card)" }}
      >
        <CtaContent
          title={block.title}
          description={block.description}
          titleClassName={cn(PRESET_TITLE_CLASS, "text-transparent")}
          titleStyle={{
            backgroundImage: gradient,
            backgroundClip: "text",
            WebkitBackgroundClip: "text",
          }}
          descriptionClassName={PRESET_DESCRIPTION_CLASS}
          descriptionStyle={{ color: "var(--muted-foreground)" }}
        >
          {usable.length === 0 ? null : (
            <div className="relative z-10 mt-7 flex w-full flex-wrap items-center justify-center gap-3">
              {usable.map((button) => (
                <OutboundAnchor
                  key={button.id}
                  href={button.href}
                  className="inline-flex rounded-full p-[1.5px] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
                  style={{ background: gradient }}
                >
                  <span
                    className={cn(
                      "inline-flex h-11 items-center justify-center rounded-full px-6 text-sm font-medium",
                      button.variant === "secondary" && "opacity-75",
                    )}
                    style={{
                      backgroundColor: "var(--card)",
                      color:
                        button.variant === "primary"
                          ? "var(--foreground)"
                          : "var(--muted-foreground)",
                    }}
                  >
                    {button.label}
                  </span>
                </OutboundAnchor>
              ))}
            </div>
          )}
        </CtaContent>
      </div>
    </section>
  );
}

/** 脉冲星：脉冲光环与冷色文字。 */
function PulsarBlock({ block }: { block: PageCtaBlock }) {
  const colors = CTA_PRESET_COLORS.pulsar;

  return (
    <section
      className="relative overflow-hidden rounded-[28px]"
      style={{ background: colors.background }}
    >
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <span
          className="absolute top-1/2 left-1/2 size-48 -translate-x-1/2 -translate-y-1/2 rounded-full border motion-safe:animate-ping motion-reduce:animate-none"
          style={{
            borderColor: colors.innerPulse,
            animationDuration: "3.2s",
          }}
        />
        <span
          className="absolute top-1/2 left-1/2 size-72 -translate-x-1/2 -translate-y-1/2 rounded-full border motion-safe:animate-ping motion-reduce:animate-none"
          style={{
            borderColor: colors.outerPulse,
            animationDuration: "3.2s",
            animationDelay: "0.6s",
          }}
        />
        <span
          className="absolute top-1/2 left-1/2 size-40 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            background: colors.glow,
          }}
        />
      </div>

      <CtaContent
        title={block.title}
        description={block.description}
        titleClassName={PRESET_TITLE_CLASS}
        titleStyle={{ color: colors.title }}
        descriptionClassName={PRESET_DESCRIPTION_CLASS}
        descriptionStyle={{ color: colors.description }}
      >
        <CtaButtonRow
          buttons={block.buttons}
          palette={colors.buttons}
        />
      </CtaContent>
    </section>
  );
}

/** 星云：星云色块与散点星尘。 */
function NebulaBlock({ block }: { block: PageCtaBlock }) {
  const colors = CTA_PRESET_COLORS.nebula;

  return (
    <section
      className="relative overflow-hidden rounded-[28px]"
      style={{ backgroundColor: colors.background }}
    >
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <span
          className="absolute -top-24 -left-16 size-72 rounded-full blur-3xl"
          style={{ backgroundColor: colors.violetCloud }}
        />
        <span
          className="absolute top-1/3 -right-20 size-64 rounded-full blur-3xl"
          style={{ backgroundColor: colors.pinkCloud }}
        />
        <span
          className="absolute -bottom-24 left-1/3 size-72 rounded-full blur-3xl"
          style={{ backgroundColor: colors.blueCloud }}
        />
        <span
          className="absolute inset-0"
          style={{
            backgroundImage: colors.stars,
          }}
        />
      </div>

      <CtaContent
        title={block.title}
        description={block.description}
        titleClassName={PRESET_TITLE_CLASS}
        titleStyle={{ color: colors.title }}
        descriptionClassName={PRESET_DESCRIPTION_CLASS}
        descriptionStyle={{ color: colors.description }}
      >
        <CtaButtonRow
          buttons={block.buttons}
          palette={colors.buttons}
        />
      </CtaContent>
    </section>
  );
}

/* 自定义风格 */

const MASK_STYLES: Record<PageCtaMask, CSSProperties> = {
  none: {},
  fade: {
    maskImage: "linear-gradient(to bottom, black 0%, black 35%, transparent 100%)",
    WebkitMaskImage:
      "linear-gradient(to bottom, black 0%, black 35%, transparent 100%)",
  },
  vignette: {
    maskImage: "radial-gradient(ellipse at center, black 42%, transparent 100%)",
    WebkitMaskImage:
      "radial-gradient(ellipse at center, black 42%, transparent 100%)",
  },
  inset: {
    maskImage:
      "linear-gradient(to bottom, transparent 0%, black 18%, black 82%, transparent 100%)",
    WebkitMaskImage:
      "linear-gradient(to bottom, transparent 0%, black 18%, black 82%, transparent 100%)",
  },
};

function CustomBlock({ block }: { block: PageCtaBlock }) {
  const custom = block.custom;

  const radius = clampNumber(custom.border.radius, 0, 40, 24);
  const borderWidth = clampNumber(custom.border.width, 0, 8, 1);
  const imageOpacity =
    clampNumber(custom.background.imageOpacity, 0, 100, 100) / 100;
  const imageBlur = clampNumber(custom.background.imageBlur, 0, 40, 0);
  const imageSaturation = clampNumber(
    custom.background.imageSaturation,
    0,
    200,
    100,
  );
  const textureOpacity = clampNumber(custom.background.textureOpacity, 0, 100, 12);
  const buttonBorderWidth = clampNumber(custom.button.borderWidth, 0, 8, 1);
  const buttonRadius = clampNumber(custom.button.radius, 0, 40, 10);

  const background = resolveCtaColor(custom.background.color, "surface");
  const borderColor = resolveCtaColor(custom.border.color, "border");
  const titleColor = resolveCtaColor(custom.title.color, "title");
  const subtitleColor = resolveCtaColor(custom.subtitle.color, "subtitle");
  const textureColor = resolveCtaColor(
    custom.background.textureColor,
    "texture",
  );

  const primaryBackground = resolveCtaColor(custom.button.background, "accent");
  const primaryText = resolveCtaColor(custom.button.textColor, "accentText");
  // 空心副按钮默认跟进正文前景色；一旦自定义了文字色，两种按钮就用同一个颜色。
  const secondaryText = custom.button.textColor.useDefault
    ? "var(--foreground)"
    : resolveCtaColor(custom.button.textColor, "title");
  const buttonBorder = resolveCtaColor(custom.button.borderColor, "border");

  const imageHref = safeCtaHref(custom.background.image);
  const maskStyle = MASK_STYLES[custom.background.mask];

  const primaryStyle: CSSProperties = {
    backgroundColor: primaryBackground,
    color: primaryText,
    border: buttonBorderWidth + "px solid " + buttonBorder,
    borderRadius: buttonRadius,
  };
  const secondaryStyle: CSSProperties = {
    backgroundColor: "transparent",
    color: secondaryText,
    border: buttonBorderWidth + "px solid " + buttonBorder,
    borderRadius: buttonRadius,
  };

  const usable = usableButtons(block.buttons);

  return (
    <section
      className="relative overflow-hidden"
      style={{
        backgroundColor: background,
        border: borderWidth + "px solid " + borderColor,
        borderRadius: radius,
      }}
    >
      {imageHref === null ? null : (
        // eslint-disable-next-line @next/next/no-img-element -- 地址来自媒体库或外站，不列举进 next/image 的远端清单
        <img
          src={imageHref}
          alt=""
          aria-hidden
          loading="lazy"
          className="pointer-events-none absolute inset-0 size-full object-cover"
          style={{
            opacity: imageOpacity,
            filter:
              "blur(" +
              imageBlur +
              "px) saturate(" +
              imageSaturation +
              "%)",
            ...maskStyle,
          }}
        />
      )}

      <CtaTextureLayer
        texture={custom.background.texture}
        color={textureColor}
        opacity={textureOpacity}
      />

      <CtaContent
        title={block.title}
        description={block.description}
        titleClassName={cn(
          CTA_TITLE_SIZE_CLASSES[custom.title.size],
          CTA_FONT_WEIGHT_CLASSES[custom.title.weight],
          "text-balance",
        )}
        titleStyle={{ color: titleColor }}
        descriptionClassName={cn(
          CTA_SUBTITLE_SIZE_CLASSES[custom.subtitle.size],
          CTA_FONT_WEIGHT_CLASSES[custom.subtitle.weight],
        )}
        descriptionStyle={{ color: subtitleColor }}
      >
        {usable.length === 0 ? null : (
          <div className="relative z-10 mt-7 flex w-full flex-wrap items-center justify-center gap-3">
            {usable.map((button) => (
              <OutboundAnchor
                key={button.id}
                href={button.href}
                className={cn(
                  BUTTON_BASE_CLASS,
                  CTA_BUTTON_SIZE_CLASSES[custom.button.size],
                  CTA_FONT_WEIGHT_CLASSES[custom.button.weight],
                )}
                style={
                  button.variant === "primary" ? primaryStyle : secondaryStyle
                }
              >
                {button.label}
              </OutboundAnchor>
            ))}
          </div>
        )}
      </CtaContent>
    </section>
  );
}

/* 视图 */

const PRESET_VIEWS: Record<
  Exclude<PageCtaStyle, "custom">,
  (props: { block: PageCtaBlock }) => ReactNode
> = {
  corona: CoronaBlock,
  tidal: TidalBlock,
  ring: RingBlock,
  aurora: AuroraBlock,
  pulsar: PulsarBlock,
  nebula: NebulaBlock,
};

export function CtaBlockView({ block }: { block: PageCtaBlock }) {
  const hasTitle = block.title.trim() !== "";
  const hasDescription = block.description.trim() !== "";
  const buttons = usableButtons(block.buttons);

  if (!hasTitle && !hasDescription && buttons.length === 0) return null;

  if (block.style === "custom") return <CustomBlock block={block} />;

  const PresetView = PRESET_VIEWS[block.style];

  return <PresetView block={block} />;
}

export { CtaBlockView as BlockView };
export { CtaBlockEditor } from "./cta-block-editor";
