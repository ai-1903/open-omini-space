"use client";

import { useSyncExternalStore } from "react";

/**
 * 安装失败时那句话，从「正在更新」那一页带回软件更新页。
 *
 * ── 为什么要绕这一道 ──────────────────────────────────────────────────────
 *
 * 黑屏那一页按站主要求**一个字都不留**，所以失败不能在那儿显示。而失败的原因必须
 * 让人看到 —— 校验没过、下载断了、盘写不进去，这三种都要人去处理，闷掉的话下一次
 * 点击还是同样的结果。
 *
 * 于是把话交回软件更新页，那一页本来就有显示消息的地方。
 *
 * ── 为什么是 `sessionStorage`，以及为什么走 `useSyncExternalStore` ─────────
 *
 * 这一趟是**同一个标签页里的一次整页跳转**（`location.replace`），不是要给谁分享的
 * 地址。塞进查询串的话，一段中文错误信息要在地址栏里挂着，长度还不封顶。
 *
 * ⚠️ 而**普通的 `useEffect` + `setState` 走不通**：那条路在服务端渲染时读一次
 * （服务端没有 `sessionStorage`，必然是 null）、客户端水合时再读一次（有值），
 * 两次不一样就是一次水合不匹配。`useSyncExternalStore` 自带 `getServerSnapshot`，
 * 水合那一帧用的是服务端那份，之后才切到真值 —— 这正是它存在的理由。
 * 本项目对侧边栏折叠、评论草稿用的是同一套。
 *
 * ── 快照必须是稳定的 ──────────────────────────────────────────────────────
 *
 * `getSnapshot` 的返回值会被 React 用 `Object.is` 比对，而下面那次读**是破坏性的**
 * （读完即清）。不缓存的话，React 每次重渲染再问一次就会拿到 `null`，那句话会在
 * 用户眼前闪一下然后消失。所以只取一次，取完固定住。
 *
 * 📌 存储里那份在第一次读的时候就被清掉了，因此**刷新不会**再弹一遍同一条旧报错；
 * 而写的那一边走的是 `location.replace`（整页跳转），模块状态本来就会重置，
 * 所以「同一次会话里第二次又失败」读到的仍是新写入的那条。
 */

const KEY = "icerya.update.failure";

let snapshot: { value: string | null } | undefined;

/** 没有任何外部东西会通知我们：这个值一次读完就不变了。 */
function subscribe(): () => void {
  return () => {};
}

/** 服务端没有 `sessionStorage`，所以服务端快照恒为「没有消息」。 */
function getServerSnapshot(): string | null {
  return null;
}

function readSnapshot(): string | null {
  snapshot ??= { value: take() };

  return snapshot.value;
}

function take(): string | null {
  try {
    const value = window.sessionStorage.getItem(KEY);

    if (value === null) return null;

    window.sessionStorage.removeItem(KEY);

    return value;
  } catch {
    // 无痕模式、禁用了站点数据、或者被策略挡住时都会抛。
    // 拿不到消息只是少一句话，为它把整页弄崩不值得。
    return null;
  }
}

/** 记下失败原因，供跳回去的那一页读。在「正在更新」那一页调用。 */
export function setUpdateFailure(message: string): void {
  // 下一次挂载要读到的是这一条，不是上一次缓存下来的那条。
  snapshot = undefined;

  try {
    window.sessionStorage.setItem(KEY, message);
  } catch {
    // 见 `take()`。
  }
}

/** 读一次失败原因，读完就没。没有失败过时返回 `null`。 */
export function useUpdateFailure(): string | null {
  return useSyncExternalStore(subscribe, readSnapshot, getServerSnapshot);
}
