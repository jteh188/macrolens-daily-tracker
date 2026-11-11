import {
  constants,
  openSync,
  closeSync,
  fstatSync,
  lstatSync,
  readSync,
  writeSync,
  fsyncSync,
  renameSync,
  unlinkSync,
  mkdirSync,
  realpathSync,
  existsSync,
} from "node:fs";
import path from "node:path";
export class LocalDataError extends Error {
  constructor() {
    super("local-evaluation-unavailable");
  }
}
export const deny = (): never => {
  throw new LocalDataError();
};
export function inspectDirectory(root: string) {
  const absolute = path.resolve(root);
  if (!path.isAbsolute(root) || realpathSync(root) !== absolute) return deny();
  for (let at = absolute; ; at = path.dirname(at)) {
    if (lstatSync(at).isSymbolicLink()) return deny();
    if (existsSync(path.join(at, ".git"))) return deny();
    if (path.dirname(at) === at) break;
  }
  const s = lstatSync(root);
  if (!s.isDirectory() || s.uid !== process.getuid?.() || (s.mode & 0o777) !== 0o700) return deny();
  return absolute;
}
export function privateFile(file: string) {
  const s = lstatSync(file);
  if (
    !s.isFile() ||
    s.isSymbolicLink() ||
    s.nlink !== 1 ||
    s.uid !== process.getuid?.() ||
    (s.mode & 0o777) !== 0o600
  )
    return deny();
  return s;
}
export function readPrivate(file: string, cap: number) {
  inspectDirectory(path.dirname(file));
  const prior = privateFile(file),
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const s = fstatSync(fd);
    if (s.ino !== prior.ino || s.dev !== prior.dev || s.size > cap) return deny();
    const bytes = Buffer.alloc(Math.min(s.size + 1, cap + 1));
    let offset = 0,
      n = 0;
    do {
      n = readSync(fd, bytes, offset, bytes.length - offset, null);
      offset += n;
    } while (n && offset < bytes.length);
    if (offset !== s.size || offset > cap) {
      bytes.fill(0);
      return deny();
    }
    return bytes.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}
export function syncDirectory(root: string) {
  const fd = openSync(root, constants.O_RDONLY);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
export function writeExclusive(file: string, data: Uint8Array) {
  const fd = openSync(
    file,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    let at = 0;
    while (at < data.length) {
      const n = writeSync(fd, data, at, data.length - at);
      if (n <= 0) return deny();
      at += n;
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  privateFile(file);
}
export function publishFile(root: string, name: string, data: Uint8Array) {
  if (!/^[a-z0-9-]+\.(jpg|json)$/.test(name)) return deny();
  inspectDirectory(root);
  const part = path.join(root, `${name}.part`),
    final = path.join(root, name);
  try {
    lstatSync(final);
    return deny();
  } catch (e) {
    if (!(e instanceof Error) || !("code" in e) || e.code !== "ENOENT") throw e;
  }
  writeExclusive(part, data);
  renameSync(part, final);
  syncDirectory(root);
}
export function removeOwned(root: string, name: string) {
  if (!/^[a-z0-9-]+\.(jpg|json)(\.part)?$/.test(name)) return deny();
  inspectDirectory(root);
  const file = path.join(root, name);
  try {
    privateFile(file);
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") return;
    throw e;
  }
  unlinkSync(file);
  syncDirectory(root);
}
export function takeLock(root: string) {
  inspectDirectory(root);
  const lock = path.join(root, "operation.lock");
  mkdirSync(lock, { mode: 0o700 });
  return lock;
}
