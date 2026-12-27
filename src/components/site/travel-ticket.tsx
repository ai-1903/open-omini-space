"use client";

import {
  CarFrontIcon,
  CompassIcon,
  PlaneTakeoffIcon,
  ShipIcon,
  TrainFrontIcon,
} from "lucide-react";
import {
  motion,
  useMotionTemplate,
  useSpring,
  type MotionValue,
} from "motion/react";
import * as React from "react";

import { TravelBarcode } from "./travel-barcode";
import {
  TravelGlare,
  TravelLaserText,
  TravelShineBorder,
  TravelSpotlight,
  useFinePointer,
  useTravelReducedMotion,
} from "./travel-magic";
import type {
  TravelTicketView,
  TravelTransportKind,
} from "./travel-ticket-model";

/**
 * 一张旅闻车票。
 *
 * 0.40 第二批起一个旅迹就是一张车票：票面直接展示旅迹自带的交通类型与票务字段，
 * 不再有独立的见闻卡片。桌面与平板是横版车票，移动端是竖向票根。
 *
 * 票面为直角：镭射渐变、聚光与高光都画在直角框内，裁切边缘不会再露出圆角缺口。
 * 悬停时整张票随指针倾斜（Motion 弹簧），镭射角度与文字渐变位置按指针变化；触屏
 * 设备与减弱动效下不绑定指针事件、也不渲染镭射层，票面保持静止。
 *
 * 3D 倾斜与镭射的具体来源是 Magic UI 注册表的 magic-card（指针聚光）、glare-hover
 * （斜向高光）与 animated-gradient-text（文字渐变），改写版在 travel-magic.tsx。
 */

const TILT_SPRING = { stiffness: 220, damping: 24, mass: 0.7 } as const;
const LASER_SPRING = { stiffness: 120, damping: 26, mass: 1 } as const;

/** 交通类型图标。 */
function TransportIcon({
  kind,
  className,
}: {
  kind: TravelTransportKind | null;
  className?: string;
}) {
  const Icon =
    kind === "flight"
      ? PlaneTakeoffIcon
      : kind === "train"
        ? TrainFrontIcon
        : kind === "ship"
          ? ShipIcon
          : kind === "driving"
            ? CarFrontIcon
            : CompassIcon;

  return <Icon className={className ?? "size-4"} aria-hidden="true" />;
}

/** 承运方标志；未设置标志时退回交通类型图标。 */
function CarrierMark({
  logo,
  kind,
  compact = false,
}: {
  logo: string | null;
  kind: TravelTransportKind | null;
  compact?: boolean;
}) {
  const box = compact ? "size-9" : "size-12";
  const icon = compact ? "size-4" : "size-5";

  return (
    <span
      className={`relative grid ${box} shrink-0 place-items-center overflow-hidden border border-border/70 bg-card/85`}
    >
      {logo === null ? (
        <TransportIcon kind={kind} className={icon} />
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element -- 标志由站主在图片管理器选择，可能是任意上传源。 */
        <img
          src={logo}
          alt=""
          className="size-full object-contain p-1.5"
          loading="lazy"
          decoding="async"
        />
      )}
      <TravelShineBorder borderWidth={1} duration={7} />
    </span>
  );
}

/** 票面背景：图片压低对比度铺满整张票，上面盖一层表面色保证文字可读。 */
function TicketBackdrop({ image }: { image: string | null }) {
  return (
    <>
      {image === null ? null : (
        /* eslint-disable-next-line @next/next/no-img-element -- 票面背景由站主在图片管理器选择，可能是任意上传源。 */
        <img
          src={image}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full object-cover opacity-30 saturate-125"
          loading="lazy"
          decoding="async"
        />
      )}
      <span aria-hidden="true" className="travel-ticket-scrim" />
    </>
  );
}

/**
 * 行程下方的第二行：机场三字码与时刻。
 *
 * 飞机票显示机场代码（如 PEK），其他票种只显示时刻；两者皆无时不渲染，
 * 避免多出一行空白。
 */
function RouteMetaLine({
  code,
  time,
  align = "left",
}: {
  code: string | null;
  time: string | null;
  align?: "left" | "right";
}) {
  const parts = [code, time].filter(
    (value): value is string => value !== null && value !== "",
  );
  if (parts.length === 0) return null;

  return (
    <p
      className={`mt-1 text-xs tabular-nums text-muted-foreground ${
        align === "right" ? "text-right" : ""
      }`}
    >
      {parts.join(" · ")}
    </p>
  );
}

/** 票面小标签：全部英文大写，由样式表统一字距。 */
function Label({ children }: { children: React.ReactNode }) {
  return <span className="travel-ticket-label">{children}</span>;
}

/**
 * 票面条码：内容是对票面元信息做稳定散列，飞机用 PDF417，火车与船用 Code128。
 * 自驾与此项无关，不渲染。
 *
 * 位置在主票内部的下方留白处（直角框内、黑条白底），不占用行程与信息区。
 */
function TicketBarcodeInline({ ticket }: { ticket: TravelTicketView }) {
  if (ticket.transportKind === null || ticket.transportKind === "driving") {
    return null;
  }

  return (
    <div className="mt-auto pt-3">
      <TravelBarcode
        transportKind={ticket.transportKind}
        carrier={ticket.carrier}
        code={ticket.code}
        departure={ticket.departure}
        arrival={ticket.arrival}
        departAt={ticket.departAt}
        arriveAt={ticket.arriveAt}
        className="h-12 w-full md:h-14 md:w-64"
      />
    </div>
  );
}

/**
 * 主票下方的横条：重复 Code、Date、Gate 三项精简信息。
 *
 * 与右侧竖票根的信息重复是刻意的 —— 真实票据的主票与副票都印关键信息。
 * 自驾不是票据，不渲染该横条。
 */
function TicketInfoStrip({
  ticket,
  pan,
}: {
  ticket: TravelTicketView;
  pan?: MotionValue<number>;
}) {
  if (ticket.transportKind === "driving") return null;

  return (
    <dl className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
      <div className="flex min-w-0 items-baseline gap-2">
        <dt>
          <Label>CODE</Label>
        </dt>
        <dd className="truncate font-mono text-xs font-semibold tabular-nums">
          {ticket.code === null ? (
            "—"
          ) : (
            <TravelLaserText pan={pan}>{ticket.code}</TravelLaserText>
          )}
        </dd>
      </div>

      <div className="flex items-baseline gap-2">
        <dt>
          <Label>DATE</Label>
        </dt>
        <dd className="text-xs tabular-nums">
          {ticket.dateLabel ?? "—"}
        </dd>
      </div>

      {ticket.gateway === null ? null : (
        <div className="flex min-w-0 items-baseline gap-2">
          <dt>
            <Label>GATE</Label>
          </dt>
          <dd className="truncate text-xs">{ticket.gateway}</dd>
        </div>
      )}
    </dl>
  );
}

/**
 * 票根：只保留关键票面信息（编号、日期、站台或登机口）。
 *
 * 桌面端票根不再重复交通类型、承运方与条码：条码移到票面下方，其余信息在主券面。
 */
function TicketStub({
  ticket,
  pan,
}: {
  ticket: TravelTicketView;
  /** 指针横向位置；悬停镭射文字由该值驱动。 */
  pan?: MotionValue<number>;
}) {
  if (ticket.transportKind === "driving") {
    return (
      <div className="flex h-full min-w-0 flex-col justify-between gap-4">
        <div className="flex items-center gap-2">
          <CarFrontIcon
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <Label>{ticket.kindLabel ?? "DRIVE"}</Label>
        </div>
        <div>
          <Label>DATE</Label>
          <p className="mt-1 truncate text-xs tabular-nums text-foreground">
            {ticket.rangeLabel ?? ticket.dateLabel ?? "—"}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-w-0 flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Label>CODE</Label>
          <p className="mt-1 truncate font-mono text-lg font-semibold tracking-tight tabular-nums">
            {ticket.code === null ? (
              "—"
            ) : (
              <TravelLaserText pan={pan}>{ticket.code}</TravelLaserText>
            )}
          </p>
        </div>

        {ticket.logo === null ? null : (
          <CarrierMark logo={ticket.logo} kind={ticket.transportKind} compact />
        )}
      </div>

      <dl className="space-y-2.5">
        <div>
          <dt>
            <Label>DATE</Label>
          </dt>
          <dd className="mt-1 truncate text-xs tabular-nums text-foreground">
            {ticket.dateLabel ?? "—"}
          </dd>
        </div>
        {ticket.gateway === null ? null : (
          <div>
            <dt>
              <Label>GATE</Label>
            </dt>
            <dd className="mt-1 truncate text-xs">{ticket.gateway}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

export type TravelTicketProps = {
  ticket: TravelTicketView;
  /** list 用于列表；detail 用于点击展开后置顶的票面。 */
  variant?: "list" | "detail";
  /** 提供时整张票可点击（键盘可聚焦）。 */
  onOpen?: (event: React.MouseEvent<HTMLElement>) => void;
  className?: string;
};

export function TravelTicket({
  ticket,
  variant = "list",
  onOpen,
  className,
}: TravelTicketProps) {
  const reduceMotion = useTravelReducedMotion();
  const finePointer = useFinePointer();
  const tiltEnabled = finePointer && !reduceMotion;

  const rotateX = useSpring(0, TILT_SPRING);
  const rotateY = useSpring(0, TILT_SPRING);
  const laser = useSpring(0, LASER_SPRING);
  const laserAngle = useSpring(110, LASER_SPRING);
  const pan = useSpring(50, LASER_SPRING);
  const spotX = useSpring(50, LASER_SPRING);
  const spotY = useSpring(50, LASER_SPRING);
  const pointerX = useSpring(0, LASER_SPRING);
  const pointerY = useSpring(0, LASER_SPRING);

  const laserBackground = useMotionTemplate`conic-gradient(from ${laserAngle}deg at ${spotX}% ${spotY}%, var(--travel-laser-blue), var(--travel-laser-orange), var(--travel-laser-purple), var(--travel-laser-red), var(--travel-laser-blue))`;

  const handlePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    if (!tiltEnabled) return;

    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const x = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const y = clamp((event.clientY - rect.top) / rect.height, 0, 1);

    rotateY.set((x - 0.5) * 12);
    rotateX.set((0.5 - y) * 9);
    spotX.set(x * 100);
    spotY.set(y * 100);
    pointerX.set(x * rect.width);
    pointerY.set(y * rect.height);
    laserAngle.set(90 + (x - 0.5) * 120);
    pan.set(20 + x * 60);
    laser.set(1);
  };

  const resetTilt = () => {
    if (!tiltEnabled) return;

    rotateX.set(0);
    rotateY.set(0);
    laser.set(0);
    spotX.set(50);
    spotY.set(50);
    pan.set(50);
  };

  const isDriving = ticket.transportKind === "driving";

  const pointerHandlers = {
    onPointerMove: handlePointerMove,
    onPointerLeave: resetTilt,
    onPointerEnter: () => {
      if (tiltEnabled) laser.set(1);
    },
  };

  const surface = (
    <motion.div
      data-travel-ticket={ticket.id}
      data-travel-ticket-variant={variant}
      style={
        tiltEnabled
          ? {
              rotateX,
              rotateY,
              transformPerspective: 1400,
              transformStyle: "preserve-3d",
            }
          : undefined
      }
      className="travel-ticket-surface"
    >
      <TicketBackdrop image={ticket.ticketBackground} />

      {/*
        效果层统一放进圆角裁剪容器：镭射的模糊外扩、聚光与斜向高光都只出现在
        票面圆角之内，不会溢出到票外。
      */}
      <span aria-hidden="true" className="travel-ticket-effects">
        <TravelGlare />
        {tiltEnabled ? (
          <>
            <TravelSpotlight x={pointerX} y={pointerY} />
            <span aria-hidden="true" className="travel-ticket-laser-layer">
              <motion.span
                aria-hidden="true"
                className="travel-ticket-laser"
                style={{ background: laserBackground, opacity: laser }}
              />
            </span>
          </>
        ) : null}
      </span>

      <div
        className={`relative z-10 flex flex-col ${
          isDriving
            ? ""
            : "md:grid md:grid-cols-[minmax(0,1fr)_1px_9.5rem] md:grid-rows-[auto_auto]"
        }`}
      >
        {/* 主票：行程 + 票内底部条码 */}
        <div className="flex min-w-0 flex-col gap-4 p-5 sm:gap-5 sm:p-6 md:col-start-1 md:row-start-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <TransportIcon
              kind={ticket.transportKind}
              className="size-4 shrink-0 text-muted-foreground"
            />
            <p className="truncate text-sm font-medium">{ticket.title}</p>
          </div>

          {/* 桌面与平板：横向行程 */}
          <div className="hidden items-end gap-3 sm:gap-4 md:flex">
            <div className="min-w-0 flex-1">
              <Label>FROM</Label>
              <p className="mt-1 truncate text-2xl font-semibold tracking-tight md:text-[1.75rem]">
                <TravelLaserText pan={tiltEnabled ? pan : undefined}>
                  {ticket.fromLabel ?? ticket.departureCode ?? "—"}
                </TravelLaserText>
              </p>
              <RouteMetaLine
                code={ticket.transportKind === "flight" ? ticket.departureCode : null}
                time={ticket.hasTicketInfo ? ticket.departTimeLabel : null}
              />
            </div>

            <span
              aria-hidden="true"
              className="flex min-w-10 flex-1 items-center gap-2 text-muted-foreground"
            >
              <span className="h-px flex-1 border-t border-dashed border-border" />
              <TransportIcon kind={ticket.transportKind} />
              <span className="h-px flex-1 border-t border-dashed border-border" />
            </span>

            <div className="min-w-0 flex-1 text-right">
              <Label>TO</Label>
              <p className="mt-1 truncate text-2xl font-semibold tracking-tight md:text-[1.75rem]">
                <TravelLaserText pan={tiltEnabled ? pan : undefined}>
                  {ticket.toLabel ?? ticket.arrivalCode ?? "—"}
                </TravelLaserText>
              </p>
              <RouteMetaLine
                align="right"
                code={ticket.transportKind === "flight" ? ticket.arrivalCode : null}
                time={ticket.hasTicketInfo ? ticket.arriveTimeLabel : null}
              />
            </div>
          </div>

          {/* 移动端：竖向行程，地名给足整行宽度 */}
          <div className="space-y-2.5 md:hidden">
            <div>
              <Label>FROM</Label>
              <p className="mt-1 truncate text-2xl font-semibold tracking-tight">
                <TravelLaserText pan={tiltEnabled ? pan : undefined}>
                  {ticket.fromLabel ?? ticket.departureCode ?? "—"}
                </TravelLaserText>
              </p>
              <RouteMetaLine
                code={ticket.transportKind === "flight" ? ticket.departureCode : null}
                time={ticket.hasTicketInfo ? ticket.departTimeLabel : null}
              />
            </div>

            <span
              aria-hidden="true"
              className="flex items-center gap-2 text-muted-foreground"
            >
              <span className="h-px flex-1 border-t border-dashed border-border" />
              <TransportIcon kind={ticket.transportKind} />
              <span className="h-px flex-1 border-t border-dashed border-border" />
            </span>

            <div>
              <Label>TO</Label>
              <p className="mt-1 truncate text-2xl font-semibold tracking-tight">
                <TravelLaserText pan={tiltEnabled ? pan : undefined}>
                  {ticket.toLabel ?? ticket.arrivalCode ?? "—"}
                </TravelLaserText>
              </p>
              <RouteMetaLine
                code={ticket.transportKind === "flight" ? ticket.arrivalCode : null}
                time={ticket.hasTicketInfo ? ticket.arriveTimeLabel : null}
              />
            </div>
          </div>

          {ticket.transportKind === "driving" ? (
            <div className="flex items-baseline gap-3 border-t border-dashed border-border/70 pt-3">
              <Label>DATE</Label>
              <p className="truncate text-xs tabular-nums">
                {ticket.rangeLabel ?? ticket.dateLabel ?? "—"}
              </p>
            </div>
          ) : null}

          {/* 条码在票内底部留白处 */}
          <TicketBarcodeInline ticket={ticket} />
        </div>

        {/* 自驾不是票据：只保留路线与日期，不渲染横条与票根。 */}
        {isDriving ? null : (
          <>
            {/* 底部横条：重复 Code / Date / Gate 精简信息 */}
            <div className="border-t border-dashed border-border px-5 py-3 sm:px-6 md:col-start-1 md:row-start-2">
              <TicketInfoStrip
                ticket={ticket}
                pan={tiltEnabled ? pan : undefined}
              />
            </div>

            {/* 桌面竖分隔，跨主票与横条两行 */}
            <div
              aria-hidden="true"
              className="hidden border-l border-dashed border-border md:col-start-2 md:row-span-2 md:block"
            />

            {/* 右侧竖票根（桌面），跨两行 */}
            <div className="hidden min-w-0 p-5 sm:p-6 md:col-start-3 md:row-span-2 md:block md:py-6 md:pr-6 md:pl-5">
              <TicketStub ticket={ticket} pan={tiltEnabled ? pan : undefined} />
            </div>
          </>
        )}
      </div>
    </motion.div>
  );

  const frameClass = `travel-ticket group ${className ?? ""}`.trim();

  if (onOpen === undefined) {
    return (
      <div className={frameClass} aria-label={`车票：${ticket.title}`} {...pointerHandlers}>
        {surface}
      </div>
    );
  }

  return (
    <button
      type="button"
      className={`${frameClass} block w-full cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring`}
      aria-label={`查看旅迹车票：${ticket.title}`}
      onClick={onOpen}
      {...pointerHandlers}
    >
      {surface}
    </button>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
