"use client";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { tiers, type StoreApp } from "@/lib/apps/store-schema";
import { Shelf, Empty } from "./shared";
function Filter({
  label,
  items,
  value,
  set,
}: {
  label: string;
  items: Record<string, string>;
  value: string;
  set: (v: string) => void;
}) {
  return (
    <Select items={items} value={value} onValueChange={(v) => set(v ?? "")}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(items).map(([key, name]) => (
          <SelectItem key={key} value={key}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
export function Search({
  apps,
  initial,
}: {
  apps: StoreApp[];
  initial: string;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(initial);
  const [tier, setTier] = useState("");
  const categories = Object.fromEntries(
    apps.flatMap((a) => (a.category ? [[a.category, a.category]] : [])),
  );
  const results = apps.filter(
    (a) =>
      (!category || category === a.category) &&
      (!tier || tier === a.trustTier) &&
      [a.name, a.subtitle, a.summary, a.developer?.displayName, a.appId]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <div className="flex flex-wrap gap-3 rounded-2xl bg-card p-4">
        <Input
          type="search"
          aria-label="搜索应用"
          placeholder="应用或开发者"
          className="min-w-48 flex-1"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Filter
          label="分类"
          items={{
            "": "全部分类",
            ...categories,
            ...(initial ? { [initial]: initial } : {}),
          }}
          value={category}
          set={setCategory}
        />
        <Filter
          label="信任等级"
          items={{ "": "全部来源", ...tiers }}
          value={tier}
          set={setTier}
        />
      </div>
      {results.length ? (
        <Shelf apps={results} />
      ) : (
        <Empty message="未找到匹配的应用" />
      )}
    </>
  );
}
