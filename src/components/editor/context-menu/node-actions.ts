import {
  Braces, Image, ImageUp, LayoutPanelLeft, Link, Pencil, Table2, Trash2,
} from "lucide-react";

import { type EditorMenuContext, menuNode } from "./context";
import type { MenuAction, MenuExecution, MenuItem } from "./provider";
import { ClipboardAccessError } from "./text-actions";

type Choice = { value: string; label: string };
type ImageTarget = { key: string; alt: string; src: string };
type NodeActions = {
  imageLayouts: readonly Choice[];
  galleryLayouts: readonly Choice[];
  codeLanguages: readonly Choice[];
  tableVariants: readonly Choice[];
  image: (key: string) => ImageTarget | null;
  layout: (key: string, kind: "image" | "gallery", value: string) => void;
  currentLayout: (key: string, kind: "image" | "gallery") => string | null;
  alt: (target: ImageTarget) => Promise<void>;
  replaceImage: (key: string) => Promise<void>;
  replaceGallery: (key: string) => Promise<void>;
  editDownload: (key: string) => Promise<void>;
  language: (key: string, value: string) => void;
  tableVariant: (key: string, value: string) => void;
  remove: (key: string) => void;
};

export function nodeMenuItems(actions: NodeActions): readonly MenuItem[] {
  const is = (...types: string[]) => (context: EditorMenuContext) => Boolean(menuNode(context, ...types));
  const forNode = (type: string, run: (key: string) => void | Promise<void>) =>
    ({ context }: MenuExecution) => {
      const node = menuNode(context, type);
      if (node) return run(node.key);
    };
  const layoutOptions = (kind: "image" | "gallery", options: readonly Choice[]): MenuAction[] =>
    options.map(({ value, label }) => ({
      id: value, label, icon: LayoutPanelLeft,
      checked: (context) => {
        const node = menuNode(context, kind);
        return node ? actions.currentLayout(node.key, kind) === value : false;
      },
      run: forNode(kind, (key) => actions.layout(key, kind, value)),
    }));

  return [
    { id: "image-alt", group: 40, order: 0, label: "编辑替代文本", icon: Pencil, visible: is("image"),
      run: forNode("image", (key) => {
        const image = actions.image(key);
        if (image) return actions.alt(image);
      }) },
    { id: "image-replace", group: 40, order: 1, label: "替换图片", icon: ImageUp, visible: is("image"),
      run: forNode("image", actions.replaceImage) },
    { id: "gallery-replace", group: 40, order: 1, label: "编辑相册图片", icon: ImageUp, visible: is("gallery"),
      run: forNode("gallery", actions.replaceGallery) },
    { id: "download-edit", group: 40, order: 0, label: "编辑下载卡片", icon: Pencil, visible: is("download-card"),
      run: forNode("download-card", actions.editDownload) },
    { id: "image-layout", group: 40, order: 2, label: "图片布局", icon: Image, visible: is("image"),
      children: layoutOptions("image", actions.imageLayouts) },
    { id: "gallery-layout", group: 40, order: 2, label: "相册布局", icon: LayoutPanelLeft, visible: is("gallery"),
      children: layoutOptions("gallery", actions.galleryLayouts) },
    { id: "image-copy-url", group: 50, order: 0, label: "复制图片地址", icon: Link, visible: is("image"),
      enabled: (context) => {
        const node = menuNode(context, "image");
        return Boolean(node && actions.image(node.key)?.src);
      },
      run: async ({ context }) => {
        const node = menuNode(context, "image");
        const src = node && actions.image(node.key)?.src;
        if (!src) return;
        try {
          await navigator.clipboard.writeText(src);
        } catch {
          throw new ClipboardAccessError("无法复制图片地址。请检查浏览器的剪贴板权限。");
        }
      } },
    { id: "code-language", group: 40, order: 1, label: "代码语言", icon: Braces, visible: is("code"),
      children: actions.codeLanguages.map(({ value, label }) => ({
        id: value, label, icon: Braces, run: forNode("code", (key) => actions.language(key, value)),
      })) },
    { id: "table-style", group: 40, order: 1, label: "表格样式", icon: Table2, visible: is("table"),
      children: actions.tableVariants.map(({ value, label }) => ({
        id: value, label, icon: Table2, run: forNode("table", (key) => actions.tableVariant(key, value)),
      })) },
    { id: "delete-decorator", group: 90, order: 0, icon: Trash2, destructive: true,
      label: (context) => is("image")(context) ? "删除图片" : is("gallery")(context) ? "删除相册" : "删除下载卡片",
      visible: is("image", "gallery", "download-card"),
      run: ({ context }) => {
        const node = menuNode(context, "image", "gallery", "download-card");
        if (node) actions.remove(node.key);
      } },
  ];
}
