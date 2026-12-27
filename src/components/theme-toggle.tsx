"use client";

import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { withViewTransition } from "@/lib/view-transition";

const OPTIONS = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon },
] as const;

type ThemeChoice = (typeof OPTIONS)[number]["value"];

/**
 * 换了模式之后是不是深色。
 *
 * `system` 要自己去问系统，不能拿 `theme` 直接判 —— 后者是字符串 `"system"`，而
 * 过渡要铺的是「接下来真正会变成的深浅」。
 */
function resolvesToDark(choice: ThemeChoice): boolean {
  if (choice === "dark") return true;
  if (choice === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function ThemeToggle() {
  const { theme, resolvedTheme, setTheme } = useTheme();

  function choose(choice: ThemeChoice) {
    /*
      演出来之后还是同一个样子，就不演。

      最常撞上的是「系统（深色）-> 手动深色」：模式确实变了（从跟随系统变成固定），
      但屏幕上一个像素都不会动 —— 此时跑一次整屏过渡，读起来像界面自己抽了一下。
      系统此刻是浅色时选「浅色」、连着点两次同一项，都是同一件事。

      `resolvedTheme` 是当前真正显示着的一份（已经解开了 `system`），所以判据是
      「接下来会变成的深浅」与「现在显示的深浅」比，不是拿两个字符串比。未挂载时
      读出来是 undefined —— 未知不当「相同」，照常演。

      仍然要 setTheme：此处改的是偏好（跟随系统，还是固定某一套），而偏好要存下来。
      不演过渡不等于什么都不做。
    */
    if (
      resolvedTheme !== undefined &&
      resolvesToDark(choice) === (resolvedTheme === "dark")
    ) {
      setTheme(choice);
      return;
    }

    /*
      过渡由浏览器拍下切换前后的两张快照再交叉淡化，见 `lib/view-transition.ts`。
      「减少动态效果」与不支持视图过渡的浏览器在 lib/view-transition.ts 里已经挡掉，
      由该函数直接换模式。
    */
    withViewTransition(() => setTheme(choice));
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="icon-sm" aria-label="Change theme">
            {/*
              The resolved theme lives as a class on <html>, so CSS can pick the
              icon with no mount check and no hydration mismatch — unlike
              reading `theme`, which is undefined until the client boots.
              Both icons render; exactly one is ever displayed.
            */}
            <SunIcon className="dark:hidden" />
            <MoonIcon className="hidden dark:block" />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="min-w-36">
        {OPTIONS.map(({ value, label, icon: Icon }) => (
          <DropdownMenuItem
            key={value}
            onClick={() => choose(value)}
            className="justify-between"
          >
            <span className="flex items-center gap-2">
              <Icon className="size-4 text-muted-foreground" />
              {label}
            </span>
            {/*
              Safe to read `theme` here: the popup only exists once open, which
              is always after hydration, so there is nothing to desync from SSR.
            */}
            {theme === value ? (
              <span className="size-1.5 rounded-full bg-foreground" />
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
