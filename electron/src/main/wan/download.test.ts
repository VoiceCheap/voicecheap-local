import { createHash } from 'node:crypto';
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WAN_MODEL_ORIGIN, type WanMode } from '../../shared/wan';
import { WAN_REVISION, wanWeights, weightsFor, type WanWeight } from './catalog';
import { WanDownloader } from './download';

vi.mock('./catalog', async (original) => ({
  ...(await original<typeof import('./catalog')>()),
  weightsFor: vi.fn(),
}));
const capacity = vi.hoisted(() => vi.fn());
const listFolder = vi.hoisted(() => vi.fn());
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return {
    ...fs,
    link: vi.fn(fs.link),
    statfs: capacity,
    readdir: listFolder.mockImplementation(fs.readdir),
  };
});

const bytes = Buffer.from('tiny');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const tiny = (weight: WanWeight): WanWeight => ({ ...weight, size: bytes.length, sha256 });
const clip = tiny(wanWeights.clip);
const text = tiny(wanWeights.text);
const request = vi.fn<typeof fetch>();
const reserve = 2n * 1024n ** 3n;
const idle = { state: 'idle', received: 0, total: 0 };
let root: string;
let models: string;
let folder: string;
let destination: string;
let downloader: WanDownloader;

beforeEach(async () => {
  vi.stubGlobal('fetch', request.mockReset());
  vi.mocked(weightsFor).mockReset().mockReturnValue([clip]);
  capacity.mockReset().mockResolvedValue({ bavail: reserve + 100n, bsize: 1n });
  root = await mkdtemp(join(await realpath(tmpdir()), 'wan-'));
  models = join(root, 'ComfyUI', 'models');
  folder = join(models, clip.folder);
  destination = join(folder, clip.name);
  await mkdir(folder, { recursive: true });
  await mkdir(join(models, text.folder));
  downloader = new WanDownloader();
});

async function settled() {
  await vi.waitFor(
    () => {
      expect(['choosing', 'downloading']).not.toContain(downloader.status().state);
    },
    { interval: 5 },
  );
  return downloader.status();
}

async function run(path = models, mode: WanMode = 'clip') {
  await downloader.start(mode, async () => path);
  return settled();
}

afterEach(async () => {
  downloader.cancel();
  await settled();
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
});

it('never expands the confirmed subset on a different disk or accepts an unknown file', async () => {
  vi.mocked(weightsFor).mockReturnValue([clip, text]);
  const choose = vi.fn(async () => models);
  for (const files of [[], [clip.name, clip.name], [clip.name, '../other']]) {
    expect(await downloader.start('clip', choose, files)).toEqual({ ok: false, error: 'invalid' });
  }
  expect(choose).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(new Response(bytes));
  await downloader.start('clip', choose, [clip.name]);
  expect(await settled()).toMatchObject({ state: 'done', total: bytes.length });
  expect(request).toHaveBeenCalledTimes(1);
  expect(await readFile(destination)).toEqual(bytes);
  expect(await readdir(join(models, text.folder))).toEqual([]);
});

it('locks synchronously before selection and ignores a cancelled selection', async () => {
  expect(downloader.status()).toEqual(idle);
  const choose = vi.fn(async () => models);
  const first = downloader.start('clip', choose);
  expect(downloader.status().state).toBe('choosing');
  const second = downloader.start('portrait', choose);
  downloader.cancel();
  expect(await second).toEqual({ ok: false, error: 'busy' });
  expect(choose).toHaveBeenCalledTimes(1);
  expect(await first).toEqual({ ok: true, value: idle });
  expect(await downloader.start('clip', async () => null)).toEqual({ ok: true, value: idle });
  expect(request).not.toHaveBeenCalled();
  expect(capacity).not.toHaveBeenCalled();
});

it('releases the lock and only returns a typed error when selection fails', async () => {
  const result = await downloader.start('clip', async () => {
    throw new Error(models);
  });
  expect(result).toEqual({ ok: false, error: 'folder' });
  expect(downloader.status()).toEqual({ ...idle, state: 'error', error: 'folder' });
  expect(await downloader.start('clip', async () => null)).toEqual({ ok: true, value: idle });
});

function redirect(location: string) {
  return new Response(null, { status: 302, headers: { location } });
}

it('fetches only the pinned missing weight, follows anonymous Hub/CDN redirects and reuses both on retry', async () => {
  const portrait = tiny(wanWeights.portrait);
  vi.mocked(weightsFor).mockReturnValue([text, portrait]);
  await writeFile(join(models, text.folder, text.name), bytes);
  capacity.mockResolvedValue({ bavail: reserve + BigInt(bytes.length), bsize: 1n });
  const cdn = 'https://cas-bridge.xethub.hf.co/xet-bridge/file?signature=temporary';
  const regional = 'https://us.aws.cdn.hf.co/file?signature=temporary';
  request
    .mockResolvedValueOnce(redirect('/relative'))
    .mockResolvedValueOnce(redirect(cdn))
    .mockResolvedValueOnce(redirect(regional))
    .mockResolvedValueOnce(new Response(bytes, { headers: { 'content-length': '4' } }));
  const done = { state: 'done', received: 8, total: 8 };
  expect(await run(models, 'portrait')).toEqual(done);
  expect(weightsFor).toHaveBeenCalledWith('portrait');
  expect(capacity).toHaveBeenCalledWith(folder, { bigint: true });
  expect(request.mock.calls.map(([url]) => String(url))).toEqual([
    `${WAN_MODEL_ORIGIN}/resolve/${WAN_REVISION}/split_files/${portrait.folder}/${portrait.name}`,
    'https://huggingface.co/relative',
    cdn,
    regional,
  ]);
  for (const [, init] of request.mock.calls) {
    expect(init).toMatchObject({ redirect: 'manual', credentials: 'omit' });
    expect([...new Headers(init?.headers).keys()]).toEqual(['accept-encoding']);
  }
  expect(await readFile(join(folder, portrait.name))).toEqual(bytes);
  expect(await readdir(folder)).toEqual([portrait.name]);
  capacity.mockClear();
  expect(await run(models, 'portrait')).toEqual(done);
  expect(request).toHaveBeenCalledTimes(4);
  expect(capacity).not.toHaveBeenCalled();
});

it('preflights the sum of missing bytes plus 2 GiB on the target volume before fetching', async () => {
  vi.mocked(weightsFor).mockReturnValue([clip, text]);
  capacity.mockResolvedValue({ bavail: reserve + 7n, bsize: 1n });
  expect(await run()).toMatchObject({ state: 'error', error: 'disk' });
  expect(capacity).toHaveBeenCalledWith(folder, { bigint: true });
  expect(request).not.toHaveBeenCalled();
});

it('fails closed when the destination volume cannot report available space', async () => {
  capacity.mockRejectedValueOnce(new Error(folder));
  expect(await run()).toEqual({ state: 'error', error: 'disk', received: 0, total: 4 });
  expect(request).not.toHaveBeenCalled();
});

it('refuses a path outside the model subfolder even if the catalog changes', async () => {
  vi.mocked(weightsFor).mockReturnValue([{ ...clip, name: '../other.safetensors' }]);
  expect(await run()).toMatchObject({ state: 'error', error: 'folder' });
  expect(request).not.toHaveBeenCalled();
});

it('rejects arbitrary paths, absent directories and symlinked ancestors or subfolders', async () => {
  const other = join(root, 'other');
  await mkdir(join(other, clip.folder), { recursive: true });
  const alias = join(root, 'alias');
  await symlink(join(root, 'ComfyUI'), alias, 'junction');
  const linked = join(root, 'models');
  await symlink(models, linked, 'junction');
  const error = { state: 'error', error: 'folder' };
  for (const path of [
    'models',
    other,
    join(root, 'missing', 'models'),
    linked,
    join(alias, 'models'),
  ]) {
    expect(await run(path)).toMatchObject(error);
  }
  await rm(folder, { recursive: true });
  expect(await run()).toMatchObject(error);
  await symlink(other, folder, 'junction');
  expect(await run()).toMatchObject(error);
  expect(request).not.toHaveBeenCalled();
});

it.each(['wrong size', 'fake'])(
  'preserves an existing weight with %s and fetches nothing',
  async (content) => {
    vi.mocked(weightsFor).mockReturnValue([text, clip]);
    await writeFile(destination, content);
    expect(await run()).toMatchObject({ state: 'error', error: 'conflict' });
    expect(await readFile(destination, 'utf8')).toBe(content);
    expect(request).not.toHaveBeenCalled();
  },
);

it('refuses a linked weight even if the linked bytes match', async () => {
  const other = join(root, 'outside');
  await writeFile(other, bytes);
  await symlink(other, destination);
  expect(await run()).toMatchObject({ state: 'error', error: 'conflict' });
  expect(request).not.toHaveBeenCalled();
  expect(await readFile(other)).toEqual(bytes);
});

it.each([
  'http://huggingface.co/weight',
  'https://huggingface.co.untrusted.test/weight',
  'https://untrusted-cdn.hf.co/weight',
  'https://user:pass@cdn-lfs.hf.co/weight',
  'https://cdn-lfs.hf.co:8443/weight',
  'https://127.0.0.1/weight',
])('stops before following an unsafe redirect to %s', async (url) => {
  request.mockResolvedValue(redirect(url));
  expect(await run()).toMatchObject({ state: 'error', error: 'downloadFailed' });
  expect(request).toHaveBeenCalledTimes(1);
  expect(await readdir(folder)).toEqual([]);
});

it('bounds redirect chains', async () => {
  request.mockResolvedValue(redirect('https://cdn-lfs-us-1.hf.co/loop'));
  expect(await run()).toMatchObject({ state: 'error', error: 'downloadFailed' });
  expect(request).toHaveBeenCalledTimes(6);
  expect(await readdir(folder)).toEqual([]);
});

it.each([
  ['unavailable', () => new Response(null, { status: 403 })],
  ['partial', () => new Response(bytes, { status: 206 })],
  ['wrong length header', () => new Response(bytes, { headers: { 'content-length': '5' } })],
  ['short body', () => new Response('tin')],
  ['oversized body', () => new Response('tiny!')],
  ['wrong digest', () => new Response('fake')],
  [
    'transport failure',
    () => {
      throw new Error(models);
    },
  ],
] as const)('cleans up without publishing on %s', async (_, response) => {
  request.mockImplementationOnce(async () => response());
  expect(await run()).toMatchObject({ state: 'error', error: 'downloadFailed' });
  expect(downloader.status().received).toBeLessThanOrEqual(bytes.length);
  expect(await readdir(folder)).toEqual([]);
});

it.each(['EACCES', 'EPERM', 'EROFS'])(
  'reports %s as a folder problem before fetching',
  async (code) => {
    listFolder.mockRejectedValueOnce(Object.assign(new Error('permission'), { code }));
    expect(await run()).toMatchObject({ state: 'error', error: 'folder' });
    expect(request).not.toHaveBeenCalled();
  },
);

it('clears a past error only when its own models are ready', async () => {
  capacity.mockResolvedValueOnce({ bavail: 0n, bsize: 1n });
  await run();
  downloader.modelsReady('portrait');
  expect(downloader.rendererStatus()).toMatchObject({
    mode: 'clip',
    state: 'error',
    error: 'disk',
  });
  downloader.modelsReady('clip');
  expect(downloader.status()).toEqual(idle);
});

it('checks hard-link support before fetching and leaves no probe behind', async () => {
  vi.mocked(link).mockRejectedValueOnce(
    Object.assign(new Error('unsupported'), { code: 'ENOTSUP' }),
  );
  expect(await run()).toMatchObject({ state: 'error', error: 'folder' });
  expect(request).not.toHaveBeenCalled();
  expect(await readdir(folder)).toEqual([]);
});

it('reclaims only its own abandoned temporary file before checking disk space', async () => {
  const owner = createHash('sha256').update(hostname()).digest('hex').slice(0, 16);
  const base = join(folder, '.' + clip.name + '.voicecheap-' + owner + '-');
  const abandoned = 123456;
  const kill = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    expect(signal).toBe(0);
    if (pid === abandoned) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    return true;
  });
  try {
    async function partial(pid: number, offset: bigint) {
      await writeFile(base, 'tiny');
      const { ino } = await lstat(base, { bigint: true });
      const part = base + pid + '-' + (ino + offset) + '.part';
      await rename(base, part);
      return part;
    }
    const active = await partial(process.pid, 0n);
    const stale = await partial(abandoned, 0n);
    const other = await partial(abandoned, 100000000n);
    capacity.mockResolvedValueOnce({ bavail: 0n, bsize: 1n });
    expect(await run()).toMatchObject({ error: 'disk' });
    expect(await readFile(active, 'utf8')).toBe('tiny');
    expect(await readFile(other, 'utf8')).toBe('tiny');
    await expect(readFile(stale)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    kill.mockRestore();
  }
});

it('returns immediately, reports streamed bytes and cancels without removing other partial files', async () => {
  const stale = `${clip.name}.part`;
  await writeFile(join(folder, stale), 'untouched');
  request.mockImplementationOnce(
    async (_, options) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.subarray(0, 2));
            options!.signal!.addEventListener('abort', () =>
              controller.error(new Error('aborted')),
            );
          },
        }),
      ),
  );
  const started = await downloader.start('clip', async () => models);
  expect(started).toEqual({ ok: true, value: { state: 'downloading', received: 0, total: 4 } });
  await vi.waitFor(() => expect(downloader.status().received).toBe(2), { interval: 5 });
  expect(await downloader.start('clip', async () => null)).toEqual({ ok: false, error: 'busy' });
  await downloader.close();
  expect(downloader.status()).toEqual(idle);
  expect(await readdir(folder)).toEqual([stale]);
  expect(await readFile(join(folder, stale), 'utf8')).toBe('untouched');
  request.mockResolvedValueOnce(new Response(bytes));
  expect(await run()).toEqual({ state: 'done', received: 4, total: 4 });
});

it('never replaces or deletes a competing writer’s file', async () => {
  request.mockImplementationOnce(async () => {
    await writeFile(destination, 'winner');
    return new Response(bytes);
  });
  expect(await run()).toMatchObject({ state: 'error', error: 'conflict' });
  expect(await readFile(destination, 'utf8')).toBe('winner');
  expect(await readdir(folder)).toEqual([clip.name]);
});

it('checks an identical competing file without double counting or downloading the next one again', async () => {
  vi.mocked(weightsFor).mockReturnValue([clip, text]);
  request.mockImplementationOnce(async () => {
    await writeFile(destination, bytes);
    await writeFile(join(models, text.folder, text.name), bytes);
    return new Response(bytes);
  });
  expect(await run()).toEqual({ state: 'done', received: 8, total: 8 });
  expect(request).toHaveBeenCalledTimes(1);
  expect(await readdir(folder)).toEqual([clip.name]);
});

it('does not publish or remove a replacement placed under the temporary name', async () => {
  request.mockImplementationOnce(async () => {
    const [part] = await readdir(folder);
    await rename(join(folder, part), join(root, 'moved'));
    await writeFile(join(folder, part), 'other');
    return new Response(bytes);
  });
  expect(await run()).toMatchObject({ state: 'error', error: 'conflict' });
  const files = await readdir(folder);
  expect(files).toEqual([expect.stringMatching(/\.part$/)]);
  expect(await readFile(join(folder, files[0]), 'utf8')).toBe('other');
});

it('retains a verified multi-chunk weight when a later transfer fails', async () => {
  vi.mocked(weightsFor).mockReturnValue([clip, text]);
  const chunks = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 1));
      controller.enqueue(bytes.subarray(1));
      controller.close();
    },
  });
  request.mockResolvedValueOnce(new Response(chunks)).mockRejectedValueOnce(new Error('offline'));
  expect(await run()).toEqual({ state: 'error', received: 4, total: 8, error: 'downloadFailed' });
  expect(await readFile(destination)).toEqual(bytes);
  expect(await readdir(join(models, text.folder))).toEqual([]);
});

it('refuses to publish if the destination folder was swapped for a link during transfer', async () => {
  const moved = join(root, 'moved');
  request.mockImplementationOnce(async () => {
    await rename(folder, moved);
    await symlink(moved, folder, 'junction');
    return new Response(bytes);
  });
  expect(await run()).toMatchObject({ state: 'error', error: 'folder' });
  expect(await readdir(moved)).toEqual([]);
});
