// next/headers 的桩，供安装器的种子捆绑使用。
//
// 种子进程无 HTTP 请求，cookie 与 header 取值为空。返回空容器而非抛错：
// 抛错会把「此处不可用」表现成种子失败，而调用方本就按缺省值处理。

const EMPTY = {
  get: () => undefined,
  getAll: () => [],
  has: () => false,
  set: () => {},
  delete: () => {},
  toString: () => "",
};

export function cookies() {
  return EMPTY;
}

export function headers() {
  return new Headers();
}

export function draftMode() {
  return {
    isEnabled: false,
    enable: () => {},
    disable: () => {},
  };
}
