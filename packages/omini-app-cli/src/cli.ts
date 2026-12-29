#!/usr/bin/env node
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative as relativePath, sep } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";

const limit = 64 * 1024 * 1024;
const excluded = ["checksums.sha256", "signatures/developer.sig", "signatures/store.sig"];
const appId = /^[a-z][a-z0-9]*(\.[a-z0-9-]+){2,}$/;
const relative = /^[\w.-]+(\/[\w.-]+)*$/;

function safePath(path: string) {
  return path.length <= 255 && relative.test(path) && !path.split("/").some(part => part === "." || part === "..");
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Expected manifest object");
  return value as Record<string, unknown>;
}

function strings(value: unknown, max: number) {
  return Array.isArray(value) && value.length <= max &&
    value.every(item => typeof item === "string" && item.length > 0 && item.length <= 128);
}

function entry(value: unknown) {
  return typeof value === "string" && value.length <= 512 && /^\/?[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(value) && !value.includes("..");
}

function optionalText(value: unknown, max: number, pattern?: RegExp) {
  return value === undefined || (typeof value === "string" && value.length <= max &&
    (!pattern || pattern.test(value)));
}

function validate(raw: Buffer, files: Map<string, Buffer>) {
  const m = object(JSON.parse(raw.toString("utf8")));
  const permissions = object(m.permissions);
  const ui = object(m.ui);
  const ipc = object(m.ipc);
  if (m.schema !== "omini.app-manifest/v1" || typeof m.id !== "string" || m.id.length > 64 || !appId.test(m.id) ||
      typeof m.name !== "string" || !m.name.trim() || m.name.trim().length > 120 ||
      typeof m.version !== "string" || !/^[0-9][a-zA-Z0-9.+-]{0,63}$/.test(m.version) ||
      m.apiVersion !== "v1" || typeof m.coreVersionRange !== "string" || !m.coreVersionRange || m.coreVersionRange.length > 128 ||
      (m.runtimeTier !== "light" && m.runtimeTier !== "container") ||
      !["sideload", "developer", "trust-domain", "store"].some(tier => tier === m.trustTier) ||
      !strings(permissions.coreScopes, 32) || !strings(permissions.userScopes, 32) ||
      !Array.isArray(ipc.exports) || ipc.exports.length > 64 || !Array.isArray(ipc.imports) || ipc.imports.length > 64) {
    throw Error("Invalid manifest");
  }
  if (!optionalText(m.author, 120, /\S/) || !optionalText(m.license, 80, /\S/) || !optionalText(m.description, 500) ||
      (m.platform !== undefined && !["x86-64", "arm", "unified"].some(platform => platform === m.platform)) ||
      (m.build !== undefined && (typeof m.build !== "number" || !Number.isInteger(m.build) || m.build < 1 || m.build > 1_000_000_000)) ||
      (m.homepage !== undefined && (typeof m.homepage !== "string" || m.homepage.length > 512 ||
        !URL.canParse(m.homepage) || !["http:", "https:"].includes(new URL(m.homepage).protocol))) ||
      !optionalText(ui.publicNamespace, 120, /^\/apps\/[a-z0-9-]+$/)) throw Error("Invalid manifest metadata");
  if (m.extra !== undefined) object(m.extra);
  const capability = /^[A-Za-z][A-Za-z0-9._-]{0,95}$/;
  for (const value of ipc.exports) {
    const item = object(value);
    if (typeof item.capability !== "string" || !capability.test(item.capability) ||
        typeof item.description !== "string" || item.description.length > 300 ||
        typeof item.allowFileTransfer !== "boolean" || typeof item.maxPayloadBytes !== "number" ||
        !Number.isInteger(item.maxPayloadBytes) || item.maxPayloadBytes < 1 || item.maxPayloadBytes > 10485760) {
      throw Error("Invalid IPC export");
    }
    object(item.inputSchema);
    object(item.outputSchema);
  }
  for (const value of ipc.imports) {
    const item = object(value);
    if (typeof item.capability !== "string" || !capability.test(item.capability) ||
        typeof item.targetAppId !== "string" || item.targetAppId.length > 64 || !appId.test(item.targetAppId) ||
        typeof item.required !== "boolean") throw Error("Invalid IPC import");
  }
  if (m.runtimeTier === "container" || m.container !== undefined) {
    const c = object(m.container);
    if (typeof c.image !== "string" || c.image.length > 512 || !/^[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64}$/.test(c.image) ||
        typeof c.port !== "number" || !Number.isInteger(c.port) || c.port < 1 || c.port > 65535 ||
        typeof c.memoryMb !== "number" || !Number.isInteger(c.memoryMb) || c.memoryMb < 32 || c.memoryMb > 512 ||
        typeof c.cpus !== "number" || c.cpus < 0.1 || c.cpus > 1 ||
        typeof c.healthPath !== "string" || c.healthPath.length > 512 || !/^\/(?!\/)[a-zA-Z0-9_./~-]*$/.test(c.healthPath)) {
      throw Error("Invalid container configuration");
    }
  }
  if (ui.dashboardEntry !== undefined) {
    const dashboard = object(ui.dashboardEntry);
    if (typeof dashboard.label !== "string" || !dashboard.label.trim() || dashboard.label.trim().length > 120 ||
        !optionalText(dashboard.icon, 40, /^[a-zA-Z0-9-]+$/) || !entry(dashboard.path) || !files.has("dist/" + String(dashboard.path).replace(/^\//, ""))) throw Error("Invalid dashboard entry");
  }
  const templates = ui.pageTemplates === undefined ? [] : ui.pageTemplates;
  if (!Array.isArray(templates) || templates.length > 25) throw Error("Invalid page templates");
  for (const value of templates) {
    const template = object(value);
    if (typeof template.id !== "string" || template.id.length > 120 || typeof template.file !== "string" ||
        !template.file.startsWith("templates/") || !entry(template.file) || !files.has(template.file) ||
        !entry(template.entryPath) || !files.has("dist/" + String(template.entryPath).replace(/^\//, ""))) {
      throw Error("Invalid page template");
    }
  }
}

function filesIn(root: string) {
  const files = new Map<string, Buffer>();
  let size = 0;
  function walk(prefix: string) {
    for (const item of readdirSync(join(root, prefix), { withFileTypes: true })) {
      const name = prefix + item.name;
      if (!safePath(name)) throw Error("Invalid file name");
      if (item.isDirectory()) walk(name + "/");
      else {
        if (!item.isFile() || files.size >= 4093) throw Error("Invalid file entry");
        const file = join(root, name);
        size += statSync(file).size;
        if (size > limit) throw Error("App exceeds size limit");
        files.set(name, readFileSync(file));
      }
    }
  }
  walk("");
  return files;
}

function checksum(files: Map<string, Buffer>) {
  return [...files.keys()].filter(name => !excluded.includes(name)).sort().map(name =>
    createHash("sha256").update(files.get(name)!).digest("hex") + "  " + name + "\n").join("");
}

function octal(value: number, width: number) {
  return value.toString(8).padStart(width - 1, "0") + "\0";
}

function archive(files: Map<string, Buffer>) {
  const blocks: Buffer[] = [];
  for (const name of [...files.keys()].sort()) {
    const data = files.get(name)!;
    const header = Buffer.alloc(512);
    const split = name.length > 100 ? name.lastIndexOf("/", 155) : -1;
    const leaf = name.slice(split + 1);
    if (leaf.length > 100) throw Error("Path exceeds portable archive limits");
    header.write(leaf, 0);
    if (split >= 0) header.write(name.slice(0, split), 345);
    header.write(octal(0o644, 8), 100);
    header.write(octal(0, 8), 108);
    header.write(octal(0, 8), 116);
    header.write(octal(data.length, 12), 124);
    header.write(octal(0, 12), 136);
    header.fill(32, 148, 156);
    header.write("0", 156);
    header.write("ustar\x0000", 257);
    header.write(octal(header.reduce((a, b) => a + b, 0), 7) + " ", 148);
    blocks.push(header, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

function extract(bundle: string, root: string) {
  if (statSync(bundle).size > limit) throw Error("Archive exceeds size limit");
  const data = gunzipSync(readFileSync(bundle), { maxOutputLength: 128 * 1024 * 1024 });
  const zero = Buffer.alloc(512);
  const seen = new Set<string>();
  for (let offset = 0; offset + 1024 <= data.length;) {
    const header = data.subarray(offset, offset + 512);
    if (header.equals(zero) && data.subarray(offset).every(byte => byte === 0)) return;
    const field = (start: number, length: number) => header.subarray(start, start + length).toString("latin1").split("\0")[0];
    const sizeText = field(124, 12).trim();
    const storedChecksum = field(148, 8).trim();
    const sum = header.reduce((total, byte, index) => total + (index >= 148 && index < 156 ? 32 : byte), 0);
    const size = Number.parseInt(sizeText, 8);
    const prefix = field(345, 155);
    const name = (prefix ? prefix + "/" : "") + field(0, 100);
    const path = name.replace(/\/$/, "");
    const type = header[156];
    const end = offset + 512 + size;
    if (!safePath(path) || seen.has(path) || seen.size >= 4096 ||
        !/^[0-7]+$/.test(sizeText) || !/^[0-7]+$/.test(storedChecksum) ||
        Number.parseInt(storedChecksum, 8) !== sum || end > data.length - 1024 ||
        (type !== 48 && type !== 0 && (type !== 53 || size !== 0))) throw Error("Invalid archive entry");
    seen.add(path);
    const destination = join(root, path);
    if (type === 53) mkdirSync(destination, { recursive: true });
    else {
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, data.subarray(offset + 512, end), { flag: "wx" });
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw Error("Incomplete archive");
}

function required(files: Map<string, Buffer>, name: string) {
  const data = files.get(name);
  if (!data) throw Error("Missing " + name);
  return data;
}

function init(dir: string) {
  mkdirSync(dir);
  const manifest = {
    schema: "omini.app-manifest/v1", id: "dev.example.sample", name: "Sample App", version: "1.0.0",
    apiVersion: "v1", coreVersionRange: "*", runtimeTier: "light", trustTier: "sideload",
    permissions: { coreScopes: [], userScopes: [] },
    ui: {
      dashboardEntry: { label: "Sample App", path: "dashboard/index.html" },
      pageTemplates: [{ id: "dev.example.sample.page", file: "templates/page.yaml", entryPath: "pages/page.html" }],
    },
    ipc: { exports: [], imports: [] },
  };
  for (const [name, text] of Object.entries({
    "manifest.json": JSON.stringify(manifest, null, 2) + "\n",
    "templates/page.yaml": `schema: icerya.page-template/v1
id: dev.example.sample.page
label: Sample page
owner: dev.example.sample
version: 1
body: HIDE
blocks:
  - type: app-iframe
    appId: dev.example.sample
    entryPath: /pages/page.html
    height: 480
`,
    "dist/dashboard/index.html": "<!doctype html><title>Sample App</title><h1>Sample App</h1>\n",
    "dist/pages/page.html": "<!doctype html><title>Sample page</title><h1>Sample page</h1>\n",
  })) {
    const file = join(dir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text, { flag: "wx" });
  }
}

function keygen(dir: string) {
  mkdirSync(dir, { mode: 0o700 });
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(join(dir, "public.key"), publicKey.export({ format: "der", type: "spki" }).toString("base64url") + "\n");
  writeFileSync(join(dir, "private.pkcs8"), privateKey.export({ format: "der", type: "pkcs8" }), { mode: 0o600 });
  console.error("Keep private.pkcs8 secret. Never commit it or place it in an app directory.");
}

function pack(dir: string, out: string, key?: string) {
  if (key) {
    const location = relativePath(realpathSync(dir), realpathSync(key));
    if (!isAbsolute(location) && !location.startsWith(".." + sep)) throw Error("Keep the private key outside the app directory");
  }
  const files = filesIn(dir);
  const raw = required(files, "manifest.json");
  validate(raw, files);
  const checksums = checksum(files);
  files.set("checksums.sha256", Buffer.from(checksums));
  if (key) {
    const secret = createPrivateKey({ key: readFileSync(key), format: "der", type: "pkcs8" });
    if (secret.asymmetricKeyType !== "ed25519") throw Error("Expected an Ed25519 private key");
    files.set("signatures/developer.sig", Buffer.from(sign(null, Buffer.concat([raw, Buffer.from("\n" + checksums)]), secret).toString("base64url")));
  }
  const bytes = archive(files);
  if (bytes.length > limit) throw Error("Archive exceeds size limit");
  writeFileSync(out, bytes, { flag: "wx" });
}

function verifyArchive(file: string, key?: string) {
  const dir = mkdtempSync(join(tmpdir(), "omini-app-cli-"));
  try {
    extract(file, dir);
    const files = filesIn(dir);
    const raw = required(files, "manifest.json");
    const checksums = checksum(files);
    if (!required(files, "checksums.sha256").equals(Buffer.from(checksums))) throw Error("Checksum mismatch");
    validate(raw, files);
    if (key) {
      const pub = createPublicKey({ key: Buffer.from(readFileSync(key, "utf8").trim(), "base64url"), format: "der", type: "spki" });
      const signature = required(files, "signatures/developer.sig").toString("utf8").trim();
      if (pub.asymmetricKeyType !== "ed25519" || !/^[\w-]{86}$/.test(signature) ||
          !verify(null, Buffer.concat([raw, Buffer.from("\n" + checksums)]), pub, Buffer.from(signature, "base64url"))) {
        throw Error("Invalid developer signature");
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

try {
  const [command, path, ...options] = process.argv.slice(2);
  if (!path) throw Error("Expected an app directory or archive");
  if (command === "init" && options.length === 0) init(path);
  else if (command === "keygen" && options.length === 0) keygen(path);
  else if (command === "pack" && options[0] === "--out" && options[1] &&
    (options.length === 2 || (options.length === 4 && options[2] === "--key" && options[3]))) {
    pack(path, options[1], options[3]);
  } else if (command === "verify" && (options.length === 0 || (options.length === 2 && options[0] === "--key" && options[1]))) {
    verifyArchive(path, options[1]);
    console.log("Verified");
  } else throw Error("Usage: omini-app init <dir> | keygen <dir> | pack <dir> --out <file> [--key <private>] | verify <file> [--key <public>]");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
