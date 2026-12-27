import "server-only";

/*
 * 本站的平台标识。
 *
 * 上报给激活服务器，供其挑选更新包。包体里装着按架构构建的容器镜像，
 * arm64 的镜像在 x86 机器上无法启动。此前未上报架构，站点取到的永远是构建号
 * 最大的包，与实际架构无关，症状是更新之后站点无法启动。
 * 激活服务器侧的详述见该仓 sql/023 的文件头。
 *
 * 取值来源为 process.arch 与 process.platform。本进程即被更新的对象，
 * 所在架构决定下一个镜像的架构，宿主架构不参与判断。宿主为 arm 而容器执行
 * x86 镜像时（qemu 模拟），需要更换的仍是 x86 镜像，此时 process.arch 报 x64。
 *
 * 带上 server-only：两个 process 取值在浏览器中无意义，从客户端组件引用
 * 应当编译失败，而不是上报一个错值。
 */

/**
 * Node 的架构取值到激活服务器词表的映射。
 *
 * 两套写法不同是有意为之：x86_64 是词表里的写法（见该仓 Platform.php），
 * x64 是 Node 的。在边界上转换一次，胜过让两侧各自识别对方的写法，
 * 服务端不做模糊匹配，理由是两侧各猜一次可能得出两个答案。
 */
const ARCHES: Record<string, string> = {
  x64: "x86_64",
  arm64: "arm64",
};

/**
 * 系统取值到词表的映射。
 *
 * darwin 映射到 osx 而非 darwin：词表里三个前缀供打包者阅读，
 * 与界面上的 macOS 对应可省一层转换。见该仓 Platform::OSES。
 */
const SYSTEMS: Record<string, string> = {
  linux: "linux",
  darwin: "osx",
  win32: "windows",
};

/**
 * 本站的平台标识，形如 linux-x86_64。
 *
 * 架构无法识别时回空串，不做猜测。空串落到服务端的兜底值上
 * （见该仓 UpdateService::available()），而猜错的后果是把一类机器带入
 * 「取到无法启动的包」的路径。
 *
 * 系统可识别而架构不可识别时同样回空串：仅凭系统部分判定不了任何事。
 */
export function sitePlatform(): string {
  const arch = ARCHES[process.arch];

  if (!arch) return "";

  const system = SYSTEMS[process.platform];

  /*
    仅上报架构同样合法：包侧只标 x86_64 时两侧仍然匹配（层次匹配，
    见该仓 Platform::accepts()）。系统不在三个之列时（freebsd 等），
    报架构比报一个服务端无法识别的系统更有用。
  */
  return system ? `${system}-${arch}` : arch;
}
