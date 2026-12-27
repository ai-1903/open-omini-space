"use client";

import { Accordion } from "@base-ui/react/accordion";
import { ChevronDown } from "lucide-react";

import { SiteLink } from "@/components/site-link";
import type { FooterColumn } from "@/lib/settings/chrome";

function NavigationLinks({ links }: { links: FooterColumn["links"] }) {
  return (
    <ul className="space-y-2 text-sm leading-6">
      {links.map((link) => (
        <li key={`${link.label}-${link.href}`} className="min-w-0">
          <SiteLink
            href={link.href}
            className="inline-block max-w-full break-words py-1 text-foreground underline-offset-4 transition-colors hover:text-muted-foreground hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            {link.label}
          </SiteLink>
        </li>
      ))}
    </ul>
  );
}

/** 两种呈现共用配置和链接渲染，断点仅由 CSS 决定，避免水合时切换版式。 */
export function FooterNavigation({ columns }: { columns: FooterColumn[] }) {
  const groups = columns.filter((column) => column.title || column.links.length > 0);
  if (groups.length === 0) return null;

  return (
    <nav aria-label="页脚导航" className="min-w-0">
      <div
        className="hidden gap-x-12 gap-y-12 md:grid md:grid-cols-2 lg:grid-cols-[repeat(var(--footer-columns),minmax(0,1fr))]"
        style={{ "--footer-columns": Math.min(groups.length, 3) } as React.CSSProperties}
      >
        {groups.map((column, index) => (
          <section key={index} className="min-w-0">
            {column.title ? (
              <h2 className="mb-5 break-words text-xs font-medium tracking-[0.08em] text-muted-foreground">
                {column.title}
              </h2>
            ) : null}
            <NavigationLinks links={column.links} />
          </section>
        ))}
      </div>

      <Accordion.Root multiple defaultValue={[]} className="border-t border-border/60 md:hidden">
        {groups.map((column, index) => (
          column.title ? (
            <Accordion.Item key={index} value={index} className="border-b border-border/60">
              <Accordion.Header>
                <Accordion.Trigger className="group flex min-h-16 w-full items-center justify-between gap-4 py-5 text-left text-sm font-medium text-foreground focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
                  <span className="min-w-0 break-words">{column.title}</span>
                  <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-slow) ease-standard group-data-panel-open:rotate-180" />
                </Accordion.Trigger>
              </Accordion.Header>
              <Accordion.Panel
                className="footer-navigation-panel"
                render={(props, state) => <div {...props} inert={!state.open} />}
              >
                <div className="pb-6 pl-4 pr-2">
                  <NavigationLinks links={column.links} />
                </div>
              </Accordion.Panel>
            </Accordion.Item>
          ) : (
            // 无标题分组保持链接可见，不添加配置中不存在的菜单名称。
            <div key={index} className="border-b border-border/60 py-5">
              <NavigationLinks links={column.links} />
            </div>
          )
        ))}
      </Accordion.Root>
    </nav>
  );
}
