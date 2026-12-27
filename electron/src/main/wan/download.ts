import { createHash, randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import {
  link,
  lstat,
  open,
  readdir,
  realpath,
  statfs,
  unlink,
  type FileHandle,
} from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, join, resolve } from 'node:path';
import {
  WAN_MODEL_ORIGIN,
  type WanDownload,
  type WanError,
  type WanMode,
  type WanResult,
} from '../../shared/wan';
import { WAN_REVISION, weightsFor, type WanWeight } from './catalog';

const RESERVE = 2n * 1024n ** 3n;
const IDLE: WanDownload = { state: 'idle', received: 0, total: 0 };

class DownloadError extends Error {
  constructor(readonly code: WanError) {
    super(code);
  }
}

function failure(error: unknown): WanError {
  if (error instanceof DownloadError) return error.code;
  switch ((error as NodeJS.ErrnoException | null)?.code) {
    case 'ENOSPC':
    case 'EDQUOT':
      return 'disk';
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return 'folder';
    case 'EEXIST':
    case 'ELOOP':
      return 'conflict';
    default:
      return 'downloadFailed';
  }
}

function sameFile(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

async function directory(path: string, expected?: BigIntStats): Promise<BigIntStats> {
  try {
    const info = await lstat(path, { bigint: true });
    // Check ancestors too, including a symlink above the selected models directory.
    if (
      info.isDirectory() &&
      (await realpath(path)) === path &&
      (!expected || sameFile(info, expected))
    ) {
      return info;
    }
  } catch {
    // Missing or inaccessible folders are never created by the downloader.
  }
  throw new DownloadError('folder');
}

async function entry(path: string): Promise<BigIntStats | undefined> {
  try {
    return await lstat(path, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function allowedSource(url: URL): boolean {
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const { hostname } = url;
  return (
    hostname === 'huggingface.co' ||
    hostname === 'cas-bridge.xethub.hf.co' ||
    hostname === 'cdn.hf.co' ||
    hostname.endsWith('.cdn.hf.co') ||
    /^cdn-lfs(?:-[a-z]+-\d+)?\.(?:hf\.co|huggingface\.co)$/.test(hostname)
  );
}

async function* download(weight: WanWeight, signal: AbortSignal) {
  let url = new URL(
    `${WAN_MODEL_ORIGIN}/resolve/${WAN_REVISION}/split_files/${weight.folder}/${weight.name}`,
  );
  for (let hop = 0; hop <= 5; hop++) {
    signal.throwIfAborted();
    if (!allowedSource(url)) throw new DownloadError('downloadFailed');
    const response = await fetch(url, {
      signal,
      redirect: 'manual',
      credentials: 'omit',
      headers: { 'Accept-Encoding': 'identity' },
    });
    try {
      const location = response.headers.get('location');
      if ([301, 302, 303, 307, 308].includes(response.status) && location) {
        url = new URL(location, url);
        continue;
      }
      const length = response.headers.get('content-length');
      if (
        response.status !== 200 ||
        !response.body ||
        (length !== null && length !== String(weight.size))
      ) {
        throw new DownloadError('downloadFailed');
      }
      yield* response.body;
      return;
    } finally {
      await response.body?.cancel().catch(() => {});
    }
  }
  throw new DownloadError('downloadFailed');
}

interface Transfer {
  signal: AbortSignal;
  progress?: (bytes: number) => void;
}

async function verify(
  weight: WanWeight,
  chunks: AsyncIterable<Uint8Array>,
  { signal, progress }: Transfer,
  output?: FileHandle,
): Promise<void> {
  const hash = createHash('sha256');
  const error = output ? 'downloadFailed' : 'conflict';
  let size = 0;
  for await (const chunk of chunks) {
    signal.throwIfAborted();
    size += chunk.byteLength;
    if (size > weight.size) throw new DownloadError(error);
    hash.update(chunk);
    if (output) await output.writeFile(chunk);
    progress?.(chunk.byteLength);
  }
  if (size !== weight.size || hash.digest('hex') !== weight.sha256) throw new DownloadError(error);
}

async function reuse(path: string, weight: WanWeight, transfer: Transfer): Promise<boolean> {
  const info = await entry(path);
  if (!info) return false;
  if (!info.isFile() || info.size !== BigInt(weight.size)) throw new DownloadError('conflict');
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    if (!sameFile(info, await file.stat({ bigint: true }))) throw new DownloadError('conflict');
    const stream = file.createReadStream({ autoClose: false, signal: transfer.signal });
    await verify(weight, stream, transfer);
    const current = await entry(path);
    if (!current || !sameFile(info, current) || info.mtimeNs !== current.mtimeNs) {
      throw new DownloadError('conflict');
    }
    return true;
  } finally {
    await file.close();
  }
}

interface Target {
  weight: WanWeight;
  folder: string;
  info: BigIntStats;
  path: string;
}

// A process may have crashed before cleanup. Only reclaim our private staging
// name on the same host, with a matching inode and a provably dead process.
const owner = createHash('sha256').update(hostname()).digest('hex').slice(0, 16);
const partPrefix = (name: string) => '.' + name + '.voicecheap-' + owner + '-';

async function reclaim(folder: string, weight: WanWeight) {
  const prefix = partPrefix(weight.name);
  for (const name of await readdir(folder)) {
    if (!name.startsWith(prefix)) continue;
    const match = /^(\d+)-(\d+)\.part$/.exec(name.slice(prefix.length));
    if (!match) continue;
    const pid = Number(match[1]);
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) continue;
    try {
      process.kill(pid, 0);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ESRCH') continue;
      const path = join(folder, name);
      const info = await entry(path);
      if (
        info?.isFile() &&
        info.ino > 0n &&
        String(info.ino) === match[2] &&
        (!process.getuid || info.uid === BigInt(process.getuid()))
      ) {
        await unlink(path).catch(() => {});
      }
    }
  }
}

async function unlinkOwned(path: string, info: BigIntStats) {
  const current = await entry(path);
  if (current && sameFile(current, info)) await unlink(path);
}

async function install({ weight, folder, info, path }: Target, transfer: Transfer) {
  await directory(folder, info);
  transfer.signal.throwIfAborted();
  // Another download may have finished while we were fetching the previous weight.
  if (await reuse(path, weight, transfer)) return;
  const probe = `${path}.${randomUUID()}.probe`;
  const file = await open(probe, 'wx', 0o600);
  let part: string | undefined;
  try {
    // Test the same-volume link before transferring gigabytes on external
    // disks. Reuse that link as the staging file on supported filesystems.
    const opened = await file.stat({ bigint: true });
    const dest = join(folder, partPrefix(weight.name) + process.pid + '-' + opened.ino + '.part');
    try {
      await link(probe, dest);
      part = dest;
    } catch (e) {
      if (failure(e) === 'disk') throw e;
      throw new DownloadError('folder');
    } finally {
      await unlinkOwned(probe, opened);
    }
    await verify(weight, download(weight, transfer.signal), transfer, file);
    transfer.signal.throwIfAborted();
    await file.sync();
    await directory(folder, info);
    const written = await file.stat({ bigint: true });
    const current = await entry(part);
    if (!current || !sameFile(written, current) || written.size !== BigInt(weight.size)) {
      throw new DownloadError('conflict');
    }
    transfer.signal.throwIfAborted();
    // link is atomic and fails if another writer claimed the final name. Never rename over it.
    try {
      await link(part, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      // Verify the winner without counting the same bytes twice.
      if (!(await reuse(path, weight, { signal: transfer.signal }))) throw error;
    }
  } finally {
    try {
      if (part) await unlinkOwned(part, await file.stat({ bigint: true }));
    } finally {
      await file.close();
    }
  }
}

async function run(models: string, weights: WanWeight[], transfer: Transfer) {
  if (resolve(models) !== models || basename(models) !== 'models')
    throw new DownloadError('folder');
  await directory(models);
  const missing: Target[] = [];
  const volumes = new Map<bigint, { folder: string; required: bigint }>();
  for (const weight of weights) {
    transfer.signal.throwIfAborted();
    if (!/^[a-z_]+$/.test(weight.folder) || !/^[\w.-]+\.safetensors$/.test(weight.name)) {
      throw new DownloadError('folder');
    }
    const folder = join(models, weight.folder);
    const info = await directory(folder);
    const path = join(folder, weight.name);
    await reclaim(folder, weight);
    if (await reuse(path, weight, transfer)) continue;
    missing.push({ weight, folder, info, path });
    const volume = volumes.get(info.dev) ?? { folder, required: RESERVE };
    volume.required += BigInt(weight.size);
    volumes.set(info.dev, volume);
  }
  // A subfolder may be a mount point. Reserve space once per actual destination volume.
  for (const { folder, required } of volumes.values()) {
    const { bavail, bsize } = await statfs(folder, { bigint: true }).catch(() => {
      throw new DownloadError('disk');
    });
    if (bavail * bsize < required) throw new DownloadError('disk');
  }
  for (const target of missing) await install(target, transfer);
}

export class WanDownloader {
  private current = IDLE;
  private mode?: WanMode;
  private active?: AbortController;
  private transfer?: Promise<void>;

  async close() {
    this.cancel();
    await this.transfer;
  }

  status(): WanDownload {
    return { ...this.current };
  }

  rendererStatus(): WanDownload {
    return { ...this.status(), mode: this.mode };
  }

  modelsReady(mode: WanMode) {
    if (this.mode === mode && this.current.state === 'error') this.current = IDLE;
  }

  cancel(): void {
    this.active?.abort();
  }

  async start(
    mode: WanMode,
    chooseFolder: () => Promise<string | null>,
    requested?: string[],
  ): Promise<WanResult<WanDownload>> {
    if (this.active) return { ok: false, error: 'busy' };
    // Never expand the list shown at confirmation time, even if the user
    // picks a different model volume or a file disappears mid-dialog.
    const weights = weightsFor(mode).filter((w) => !requested || requested.includes(w.name));
    if (!weights.length || (requested && requested.length !== weights.length))
      return { ok: false, error: 'invalid' };
    const controller = new AbortController();
    this.active = controller;
    this.mode = mode;
    this.current = { ...IDLE, state: 'choosing' };
    let folder: string | null;
    try {
      folder = await chooseFolder();
    } catch {
      this.active = undefined;
      this.current = { ...IDLE, state: 'error', error: 'folder' };
      return { ok: false, error: 'folder' };
    }
    if (folder === null || controller.signal.aborted) {
      this.active = undefined;
      this.current = IDLE;
    } else {
      const total = weights.reduce((sum, weight) => sum + weight.size, 0);
      this.current = { state: 'downloading', received: 0, total };
      this.transfer = this.process(folder, weights, controller.signal);
    }
    return { ok: true, value: this.status() };
  }

  private async process(folder: string, weights: WanWeight[], signal: AbortSignal) {
    try {
      await run(folder, weights, {
        signal,
        progress: (bytes) => {
          this.current.received += bytes;
        },
      });
      this.current.state = 'done';
    } catch (error) {
      this.current = { ...this.current, state: 'error', error: failure(error) };
    } finally {
      if (signal.aborted) this.current = IDLE;
      this.active = undefined;
    }
  }
}
