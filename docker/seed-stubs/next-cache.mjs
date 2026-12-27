// next/cache 的桩，供安装器的种子捆绑使用。
//
// 种子在无请求上下文的进程内一次性执行，缓存标签与重验证均无对象可言。
// 真实 next 包在 standalone 产物内只剩 dist，子路径无法解析，故以空实现替代。
// 缺少任一导出名会让 ESM 在链接期直接失败，因此此处列全调用方用到的名字。

export function revalidateTag() {}
export function revalidatePath() {}
export function updateTag() {}
export function unstable_expireTag() {}
export function unstable_expirePath() {}
export function refresh() {}
export function unstable_noStore() {}
export function cacheTag() {}
export function cacheLife() {}

export function unstable_cache(fn) {
  return fn;
}
