/**
 * `/dreamereditor/[token]` 的同浏览器多标签页同步。
 *
 * 使用 BroadcastChannel 而非 WebSocket：临时编辑会话用于同一管理员在同一浏览器打开
 * 多个标签页，仅同源广播即可，无需服务端长连接；跨设备同步经现有保存接口完成。
 *
 * 修订号（revision）规则：每条消息携带服务端修订号，仅接受高于本地的版本并丢弃旧消息，
 * 避免乱序或并发编辑回退内容。新标签发送 `request`，已有标签回复 `state` 完成追平。
 *
 * 本模块不触碰 localStorage 与网络；在 SSR 或缺少 BroadcastChannel 的环境退化为空实现
 * （`available: false`），调用方无需判空。
 */

/** 广播频道名前缀。频道名带令牌，只有同一会话的标签会互相听到。 */
export const DREAMER_SYNC_CHANNEL_PREFIX = "omini:dreamer-sync:" as const;

/** 兼容测试替身的最小 BroadcastChannel 形状。 */
export type DreamerSyncChannel = {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  close(): void;
};

/** 频道名：同一令牌一个房间。 */
export function dreamerSyncChannelName(token: string): string {
  return `${DREAMER_SYNC_CHANNEL_PREFIX}${token}`;
}

export type DreamerSyncMessage =
  | {
      type: "publish";
      token: string;
      senderId: string;
      revision: number;
      content: string;
    }
  | {
      type: "state";
      token: string;
      senderId: string;
      revision: number;
      content: string;
    }
  | {
      type: "request";
      token: string;
      senderId: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/**
 * 运行时校验一条 BroadcastChannel 消息。
 *
 * BroadcastChannel 只保证同源，不保证消息形状；此处逐字段校验，不合格则返回 `null` 由调用方丢弃。
 */
export function parseDreamerSyncMessage(
  raw: unknown,
  expectedToken: string,
): DreamerSyncMessage | null {
  if (!isRecord(raw)) return null;
  if (raw.token !== expectedToken) return null;
  if (typeof raw.senderId !== "string" || raw.senderId === "") return null;

  const base = {
    token: expectedToken,
    senderId: raw.senderId,
  };

  if (raw.type === "request") {
    return { type: "request", ...base };
  }

  if (raw.type === "publish" || raw.type === "state") {
    const { revision, content } = raw;

    if (!isPositiveRevision(revision) || typeof content !== "string") return null;

    return {
      type: raw.type,
      ...base,
      revision,
      content,
    };
  }

  return null;
}

export type DreamerSyncRemoteUpdate = {
  revision: number;
  content: string;
  senderId: string;
  messageType: "publish" | "state";
};

export type DreamerSyncOptions = {
  token: string;
  /** 初始化时已知的当前 revision（例如 GET 到的服务端版本；新会话为 1）。 */
  revision: number;
  /** 响应其他标签的 `request` 时读取当前内容；缺省用最近一次 publish 的内容。 */
  getContent?: () => string;
  /** 收到比本地更新的远端内容时调用。 */
  onRemote: (update: DreamerSyncRemoteUpdate) => void;
  /** 可注入的频道工厂，供测试或特殊运行时使用。 */
  createChannel?: (name: string) => DreamerSyncChannel;
};

export type DreamerSyncHandle = {
  /** 当前环境是否真的建立了频道。 */
  readonly available: boolean;
  /** 当前本地已知的最新 revision。 */
  readonly revision: number;
  /**
   * 广播一次本地保存产生的新内容。
   * 传入 revision 小于本地已知版本时忽略并返回 `false`。
   */
  publish(content: string, revision: number): boolean;
  /** 主动向其他标签请求当前状态（新标签加入或重连时调用）。 */
  requestLatest(): void;
  /** 离开页面时关闭频道并移除监听。 */
  close(): void;
};

function randomSenderId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi !== undefined && typeof cryptoApi.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }

  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 创建一个同浏览器多标签页同步器。
 *
 * 创建后会立即发送一条 `request`；已有标签收到后回 `state`，从而让新标签拿到
 * 不旧于本地的内容。`onRemote` 只在远端 revision 严格大于本地时触发，并把本地
 * revision 推进到该值。
 */
export function createDreamerSync(options: DreamerSyncOptions): DreamerSyncHandle {
  const token = options.token;
  let localRevision = Number.isInteger(options.revision) && options.revision >= 1
    ? options.revision
    : 0;
  let lastContent: string | null = null;
  const senderId = randomSenderId();

  /*
    BroadcastChannel 的事件重载签名比当前所需的最小接口更宽；运行期形状一致，
    断言只用于收窄到本模块实际调用的三个方法。
  */
  const factory: ((name: string) => DreamerSyncChannel) | null =
    options.createChannel ??
    (typeof BroadcastChannel === "function"
      ? (name: string) => new BroadcastChannel(name) as DreamerSyncChannel
      : null);

  if (factory === null) {
    return {
      available: false,
      get revision() {
        return localRevision;
      },
      publish(content, revision) {
        if (!Number.isInteger(revision) || revision < localRevision) return false;
        localRevision = revision;
        lastContent = content;
        return false;
      },
      requestLatest() {},
      close() {},
    };
  }

  const channel = factory(dreamerSyncChannelName(token));

  const post = (message: DreamerSyncMessage): void => {
    try {
      channel.postMessage(message);
    } catch {
      // 频道已关闭（例如页面卸载期间触发的保存），忽略当前消息。
    }
  };

  const currentContent = (): string | null => {
    if (options.getContent !== undefined) {
      try {
        return options.getContent();
      } catch {
        return lastContent;
      }
    }
    return lastContent;
  };

  const onMessage = (event: MessageEvent): void => {
    const message = parseDreamerSyncMessage(event.data, token);
    if (message === null) return;
    if (message.senderId === senderId) return;

    if (message.type === "request") {
      if (localRevision < 1) return;
      const content = currentContent();
      if (content === null) return;

      post({
        type: "state",
        token,
        senderId,
        revision: localRevision,
        content,
      });
      return;
    }

    if (message.revision <= localRevision) return;

    localRevision = message.revision;
    lastContent = message.content;

    options.onRemote({
      revision: message.revision,
      content: message.content,
      senderId: message.senderId,
      messageType: message.type,
    });
  };

  channel.addEventListener("message", onMessage);

  const requestLatest = (): void => {
    post({ type: "request", token, senderId });
  };

  requestLatest();

  return {
    available: true,
    get revision() {
      return localRevision;
    },
    publish(content, revision) {
      if (!Number.isInteger(revision) || revision < 1) return false;
      if (revision < localRevision) return false;

      localRevision = revision;
      lastContent = content;
      post({ type: "publish", token, senderId, revision, content });
      return true;
    },
    requestLatest,
    close() {
      channel.removeEventListener("message", onMessage);
      channel.close();
    },
  };
}
