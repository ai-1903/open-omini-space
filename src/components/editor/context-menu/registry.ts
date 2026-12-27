type Registration<Context> = {
  id: string;
  group: number;
  order: number;
  visible?: (context: Context) => boolean;
};

export function createContextMenuRegistry<Context, Item extends Registration<Context> = Registration<Context>>() {
  const entries = new Map<string, Item>();
  const listeners = new Set<() => void>();
  let revision = 0;

  function notify() {
    revision += 1;
    listeners.forEach((listener) => listener());
  }

  return {
    register(item: Item) {
      if (entries.has(item.id)) throw new Error(`上下文菜单项重复注册：${item.id}`);
      entries.set(item.id, item);
      notify();
      let registered = true;
      return () => {
        if (!registered) return;
        registered = false;
        entries.delete(item.id);
        notify();
      };
    },
    items(context: Context) {
      return [...entries.values()]
        .filter((item) => item.visible?.(context) ?? true)
        .sort((a, b) => a.group - b.group || a.order - b.order || a.id.localeCompare(b.id));
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    revision: () => revision,
  };
}
