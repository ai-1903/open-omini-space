import { ArrowRightIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { SETTINGS_ICONS } from "@/components/dashboard/nav-icons";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { getGroup, sectionsForGroup } from "@/lib/settings/registry";

/**
 * A settings category's landing page.
 *
 * An overview rather than a redirect into the first module: the category is a
 * real destination, and the module list is the only place that spells out what
 * is in it. Landing here also means `/dashboard/settings/appearance` is a
 * stable URL worth linking to.
 *
 * Next 16: `params` is a Promise, and `notFound()` signals by throwing — never
 * wrap it in try/catch.
 */

export async function generateMetadata(
  props: PageProps<"/dashboard/settings/[group]">,
): Promise<Metadata> {
  const { group } = await props.params;
  return { title: getGroup(group)?.label ?? "设置" };
}

export default async function SettingsGroupPage(
  props: PageProps<"/dashboard/settings/[group]">,
) {
  const { group } = await props.params;
  const meta = getGroup(group);
  if (!meta) notFound();

  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const sections = sectionsForGroup(meta.id);
  const Icon = SETTINGS_ICONS[meta.icon];

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header className="flex items-start gap-4">
        <span
          aria-hidden
          className="grid size-12 shrink-0 place-items-center rounded-xl bg-muted text-foreground"
        >
          <Icon className="size-6" />
        </span>

        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{meta.label}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {meta.description}
          </p>
        </div>
      </header>

      <ul className="grid gap-3 sm:grid-cols-2">
        {sections.map((section) => (
          <li key={section.id}>
            {/* 与设置首页的网格项同一档表面：Card Stack，去掉线条描边。 */}
            <Link
              href={`/dashboard/settings/${meta.id}/${section.id}`}
              className="group flex h-full items-start gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/20 hover:bg-muted/35"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">
                  {section.label}
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  {section.description}
                </span>
              </span>

              <ArrowRightIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
