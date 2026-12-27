"use client";

import * as React from "react";

import type { Media } from "@/lib/db/schema";
import { FILES_COLLECTION } from "@/lib/settings/content";

// 公开正文也复用媒体节点，图库仅在用户打开选择器时加载。
const MediaGalleryModal = React.lazy(() =>
  import("@/components/media/media-gallery-modal").then((module) => ({
    default: module.MediaGalleryModal,
  })),
);

export type PickedImage = {
  id: string;
  url: string;
  filename: string;
  alt: string;
  width: number | null;
  height: number | null;
  thumbhash: string | null;
};

type PreselectedImage = Pick<PickedImage, "id" | "url">;

function toPickedImage(media: Media): PickedImage {
  const { id, url, filename, alt, width, height, thumbhash } = media;
  return { id, url, filename, alt, width, height, thumbhash };
}

type AddressKind = "file" | "icon" | "video";

type PickerRequest =
  | { mode: "address"; kind: AddressKind; resolve: (value: string | null) => void }
  | { mode: "single"; resolve: (value: PickedImage | null) => void }
  | {
      mode: "multiple";
      initial: readonly PreselectedImage[];
      resolve: (value: PickedImage[] | null) => void;
    };

export type PickerBridge = {
  pick: (kind: AddressKind) => Promise<string | null>;
  pickMany: (
    kind: "images",
    initial?: readonly PreselectedImage[],
  ) => Promise<PickedImage[] | null>;
  pickImage: () => Promise<PickedImage | null>;
  element: React.ReactNode;
};

export function usePickerBridge(): PickerBridge {
  const [session, setSession] = React.useState<{ id: number; request: PickerRequest } | null>(null);
  const nextId = React.useRef(0);
  const active = React.useRef<PickerRequest | null>(null);

  const open = React.useCallback((next: PickerRequest) => {
    // 弹窗仅处理一个请求，保留先发请求及当前选中项。
    if (active.current !== null) {
      next.resolve(null);
      return;
    }
    active.current = next;
    setSession({ id: ++nextId.current, request: next });
  }, []);

  const pick = React.useCallback(
    (kind: AddressKind) =>
      new Promise<string | null>((resolve) => open({ mode: "address", kind, resolve })),
    [open],
  );

  const pickMany = React.useCallback(
    (_kind: "images", initial: readonly PreselectedImage[] = []) =>
      new Promise<PickedImage[] | null>((resolve) =>
        open({ mode: "multiple", initial, resolve }),
      ),
    [open],
  );

  const pickImage = React.useCallback(
    () => new Promise<PickedImage | null>((resolve) => open({ mode: "single", resolve })),
    [open],
  );

  React.useEffect(
    () => () => {
      const pending = active.current;
      active.current = null;
      pending?.resolve(null);
    },
    [],
  );

  function finish(completed: PickerRequest, resolve: () => void) {
    // 旧弹窗的异步回调可能晚于下一次打开。
    if (active.current !== completed) return;
    active.current = null;
    setSession(null);
    resolve();
  }

  const request = session?.request;
  const element = !session || !request ? null : (
    <React.Suspense key={session.id} fallback={null}>
      {request.mode === "multiple" ? (
        <MediaGalleryModal
          collectionLabel="相册"
          multiple
          imagesOnly
          initialPicked={request.initial}
          onClose={() => finish(request, () => request.resolve(null))}
          onPick={(media) => finish(request, () => request.resolve(media.map(toPickedImage)))}
        />
      ) : request.mode === "single" ? (
        <MediaGalleryModal
          collectionLabel="相册"
          imagesOnly
          onClose={() => finish(request, () => request.resolve(null))}
          onPick={(media) => finish(request, () => request.resolve(toPickedImage(media)))}
        />
      ) : (
        <MediaGalleryModal
          collectionLabel={request.kind === "file" ? "文件" : "相册"}
          collectionSlug={request.kind === "file" ? FILES_COLLECTION : undefined}
          kind={request.kind === "file" ? "file" : undefined}
          imagesOnly={request.kind === "icon"}
          videosOnly={request.kind === "video"}
          onClose={() => finish(request, () => request.resolve(null))}
          onPick={(media) => finish(request, () => request.resolve(media.url))}
        />
      )}
    </React.Suspense>
  );

  return { pick, pickMany, pickImage, element };
}
