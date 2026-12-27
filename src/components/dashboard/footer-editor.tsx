"use client";

import * as React from "react";

import { RepeatableList } from "@/components/dashboard/repeatable-list";
import { StructuredSettingForm } from "@/components/settings/structured-setting-form";
import { Card, CardContent } from "@/components/ui/card";
import { ImageField } from "@/components/ui/image-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioField } from "@/components/ui/radio-field";
import { Switch } from "@/components/ui/switch";
import {
  FOOTER_COLUMNS_MAX,
  FOOTER_LEGAL_MAX,
  FOOTER_MODE_OPTIONS,
  FOOTER_TOKENS,
  expandFooterText,
  type Footer,
  type FooterColumn,
  type FooterLegalItem,
  type FooterLink,
  type FooterMode,
} from "@/lib/settings/chrome";
import { parseFooter } from "@/lib/validation/footer";

/**
 * 页脚编辑器。
 *
 * 社交图标行不在这里 —— 那份清单住在「社交链接」里，页脚只是消费它的其中一个地方。
 * 这里管的是页脚自己的内容：站名、描述、版权、自定义链接。
 *
 * ── 为什么带实时预览 ────────────────────────────────────────────────────
 * 版权文案里的 `{year}` 与 `{site_name}` 在后台看到的是字面量，在页面上看到的是
 * 展开后的结果。这两者之间的差距只能靠想象，而想象错的代价是发到线上才发现。
 * 预览用的 `year` 与 `siteName` 由服务端算好传进来 —— 客户端自己取当前年份会让
 * 服务端与客户端在跨年的那一秒渲染出不同的内容。
 */
export function FooterEditor({
  value,
  siteName,
  year,
}: {
  value: unknown;
  siteName: string;
  year: number;
}) {
  const [draft, setDraft] = React.useState<Footer>(() => parseFooter(value));

  const set = <K extends keyof Footer>(key: K, next: Footer[K]) =>
    setDraft((previous) => ({ ...previous, [key]: next }));

  const expanded = expandFooterText(draft.copyright, { year, siteName });

  return (
    <StructuredSettingForm
      settingKey="appearance.footer"
      draft={draft}
      savedHint="公开页面的页脚将立即更新。"
    >
      <Card>
        <CardContent className="space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <Label htmlFor="footer-show-title">显示站点名称</Label>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                页脚左端的图标与站名。
              </p>
            </div>
            <Switch
              id="footer-show-title"
              checked={draft.showTitle}
              onCheckedChange={(next) => set("showTitle", next)}
              className="mt-0.5"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="footer-description">描述</Label>
            <Input
              id="footer-description"
              value={draft.description}
              onChange={(event) => set("description", event.target.value)}
              placeholder="一句话，呈现于站名下方。留空则不呈现。"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="footer-copyright">版权文案</Label>
            <Input
              id="footer-copyright"
              value={draft.copyright}
              onChange={(event) => set("copyright", event.target.value)}
              className="text-sm"
            />
            <p className="text-xs text-muted-foreground">
              可使用 {FOOTER_TOKENS.join(" 与 ")} 两个占位符。
            </p>

            <div className="rounded-lg bg-muted/40 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">预览</p>
              <p className="mt-0.5 text-xs">
                {expanded.trim() === "" ? "（空）" : expanded}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <Label>自定义链接</Label>
            <p className="text-xs text-muted-foreground">
              呈现于页脚中的一组链接。
            </p>

            <RepeatableList
              items={draft.links}
              onChange={(links) => set("links", links)}
              max={8}
              addLabel="添加链接"
              emptyLabel="尚未添加自定义链接。"
              labelOf={(link, index) =>
                link.label.trim() === "" ? `第 ${index + 1} 项` : link.label
              }
              createItem={() => ({ label: "", href: "" }) satisfies FooterLink}
              renderItem={(link, index) => (
                <div className="grid gap-3 sm:grid-cols-[minmax(0,10rem)_1fr]">
                  <div className="space-y-1.5">
                    <Label
                      htmlFor={`footer-link-label-${index}`}
                      className="sr-only"
                    >
                      链接名称
                    </Label>
                    <Input
                      id={`footer-link-label-${index}`}
                      value={link.label}
                      onChange={(event) =>
                        set(
                          "links",
                          draft.links.map((current, i) =>
                            i === index
                              ? { ...current, label: event.target.value }
                              : current,
                          ),
                        )
                      }
                      placeholder="名称"
                      className="text-sm"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor={`footer-link-href-${index}`}
                      className="sr-only"
                    >
                      链接地址
                    </Label>
                    <Input
                      id={`footer-link-href-${index}`}
                      value={link.href}
                      onChange={(event) =>
                        set(
                          "links",
                          draft.links.map((current, i) =>
                            i === index
                              ? { ...current, href: event.target.value }
                              : current,
                          ),
                        )
                      }
                      placeholder="/about 或 https://…"
                      className="font-mono text-sm"
                    />
                  </div>
                </div>
              )}
            />
          </div>

          <RadioField
            id="footer-mode"
            name="footer-mode"
            label="显示模式"
            hint="定义页脚的整体排布。两种模式下内容相同，仅排布方式不同。"
            options={FOOTER_MODE_OPTIONS}
            value={draft.mode}
            onChange={(next) => set("mode", next as FooterMode)}
          />

          <div className="space-y-2">
            <Label>「更多空间」的链接列</Label>
            <p className="text-xs text-muted-foreground">
              最多 {FOOTER_COLUMNS_MAX} 列，每列一组链接。只在显示模式为「更多空间」时呈现。
            </p>

            <RepeatableList
              items={draft.columns}
              onChange={(columns) => set("columns", columns)}
              max={FOOTER_COLUMNS_MAX}
              addLabel="添加一列"
              emptyLabel="尚未添加链接列。"
              labelOf={(column, index) =>
                column.title.trim() === "" ? `第 ${index + 1} 列` : column.title
              }
              createItem={() => ({ title: "", links: [] }) satisfies FooterColumn}
              renderItem={(column, index) => (
                <div className="space-y-3">
                  <Input
                    value={column.title}
                    onChange={(event) =>
                      set(
                        "columns",
                        draft.columns.map((current, i) =>
                          i === index
                            ? { ...current, title: event.target.value }
                            : current,
                        ),
                      )
                    }
                    placeholder="列标题（可留空）"
                    className="text-sm"
                  />

                  <RepeatableList
                    items={column.links}
                    onChange={(links) =>
                      set(
                        "columns",
                        draft.columns.map((current, i) =>
                          i === index ? { ...current, links } : current,
                        ),
                      )
                    }
                    max={8}
                    addLabel="添加链接"
                    emptyLabel="本列尚未添加链接。"
                    labelOf={(link, linkIndex) =>
                      link.label.trim() === ""
                        ? `第 ${linkIndex + 1} 项`
                        : link.label
                    }
                    createItem={() => ({ label: "", href: "" }) satisfies FooterLink}
                    renderItem={(link, linkIndex) => (
                      <div className="grid gap-2 sm:grid-cols-[minmax(0,9rem)_1fr]">
                        <Input
                          value={link.label}
                          onChange={(event) =>
                            set(
                              "columns",
                              draft.columns.map((current, i) =>
                                i === index
                                  ? {
                                      ...current,
                                      links: current.links.map((item, j) =>
                                        j === linkIndex
                                          ? { ...item, label: event.target.value }
                                          : item,
                                      ),
                                    }
                                  : current,
                              ),
                            )
                          }
                          placeholder="名称"
                          className="text-sm"
                        />
                        <Input
                          value={link.href}
                          onChange={(event) =>
                            set(
                              "columns",
                              draft.columns.map((current, i) =>
                                i === index
                                  ? {
                                      ...current,
                                      links: current.links.map((item, j) =>
                                        j === linkIndex
                                          ? { ...item, href: event.target.value }
                                          : item,
                                      ),
                                    }
                                  : current,
                              ),
                            )
                          }
                          placeholder="/about 或 https://…"
                          className="font-mono text-sm"
                        />
                      </div>
                    )}
                  />
                </div>
              )}
            />
          </div>

          <div className="space-y-2">
            <Label>备案与自定义区域</Label>
            <p className="text-xs text-muted-foreground">
              呈现于页脚右下角。最多 {FOOTER_LEGAL_MAX} 条，整块留空则不显示。
              本条目不限于备案号，可填写任意内容。
            </p>

            <RepeatableList
              items={draft.legal}
              onChange={(legal) => set("legal", legal)}
              max={FOOTER_LEGAL_MAX}
              addLabel="添加一条"
              emptyLabel="尚未添加内容，页脚右下角区域不显示。"
              labelOf={(item, index) =>
                item.text.trim() === "" ? `第 ${index + 1} 条` : item.text
              }
              createItem={() =>
                ({ text: "", href: "", iconUrl: "" }) satisfies FooterLegalItem
              }
              renderItem={(item, index) => (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,12rem)_1fr]">
                    <Input
                      value={item.text}
                      onChange={(event) =>
                        set(
                          "legal",
                          draft.legal.map((current, i) =>
                            i === index
                              ? { ...current, text: event.target.value }
                              : current,
                          ),
                        )
                      }
                      placeholder="京 ICP 备 00000000 号"
                      className="text-sm"
                    />
                    <Input
                      value={item.href}
                      onChange={(event) =>
                        set(
                          "legal",
                          draft.legal.map((current, i) =>
                            i === index
                              ? { ...current, href: event.target.value }
                              : current,
                          ),
                        )
                      }
                      placeholder="链接地址（可留空）"
                      className="font-mono text-sm"
                    />
                  </div>

                  {/*
                    ⚠️ `kind="icon"` 走的是**图标**那条上传通道：它比图片通道多接受
                    SVG，上限也更小。两条通道的差别定义在服务端，这里只是选对那一条 ——
                    写成默认的 `image` 会让 SVG 传不上去，而报错说的是「类型不支持」，
                    看不出是通道选错了。
                  */}
                  <ImageField
                    id={`footer-legal-icon-${index}`}
                    label="图标"
                    value={item.iconUrl}
                    onChange={(iconUrl) =>
                      set(
                        "legal",
                        draft.legal.map((current, i) =>
                          i === index ? { ...current, iconUrl } : current,
                        ),
                      )
                    }
                    kind="icon"
                    hint="呈现于条目文字之前。可留空。"
                  />
                </div>
              )}
            />
          </div>
        </CardContent>
      </Card>
    </StructuredSettingForm>
  );
}
