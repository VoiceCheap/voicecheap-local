import { randomUUID } from 'node:crypto';
import { totalmem } from 'node:os';
import {
  WAN_MAX_IMAGE,
  WAN_MAX_AUDIO,
  isWanMode,
  wanLabels,
  type WanMode,
  type WanResult,
  type WanMedia,
  type WanJob,
  type WanRequest,
  type WanStatus,
  type WanError,
} from '../../shared/wan';
import { weightsFor } from './catalog';
import { buildWanWorkflow, outputNode, requiredNodes } from './workflow';

const imageTypes = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);
const audioTypes = new Map([
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/mpeg', 'mp3'],
]);
const maxVideo = 64 * 1024 * 1024;
const memoryGB = (bytes: number) => Math.round(bytes / 2 ** 30);
const appFolder = 'VoiceCheapStudio';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const error = (code: WanError) => ({ ok: false as const, error: code });
const ok = <T>(value: T) => ({ ok: true as const, value });
const isMedia = (v: WanMedia, types: Map<string, string>, limit: number) =>
  v &&
  types.has(v.mime) &&
  v.data instanceof Uint8Array &&
  v.data.byteLength > 0 &&
  v.data.byteLength <= limit;

export function isWanRequest(raw: unknown): raw is WanRequest {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as WanRequest;
  if (
    typeof r.prompt !== 'string' ||
    r.prompt.length > 1000 ||
    !['landscape', 'portrait', 'square'].includes(r.ratio) ||
    ![1, 2, 4].includes(r.seconds) ||
    (r.quality !== undefined && typeof r.quality !== 'boolean')
  )
    return false;
  if (r.image !== undefined && !isMedia(r.image, imageTypes, WAN_MAX_IMAGE)) return false;
  if (r.mode === 'clip') return Boolean(r.prompt.trim() || r.image) && r.audio === undefined;
  if (r.mode === 'max-text')
    return !!r.prompt.trim() && r.image === undefined && r.audio === undefined;
  if (r.mode === 'max-image') return !!r.image && r.audio === undefined;
  return (
    r.mode === 'portrait' &&
    !!r.image &&
    !!r.audio &&
    r.consent === true &&
    isMedia(r.audio, audioTypes, WAN_MAX_AUDIO)
  );
}

class ServiceError extends Error {
  constructor(readonly code: WanError) {
    super(code);
  }
}

type NodeInfo = { input?: { required?: Record<string, unknown[]> } };
type Engine = { port: number; dynamicCodec: boolean; status: WanStatus; hasJobs: boolean };
type Job = {
  mode: WanMode;
  settings: WanJob['settings'];
  id: string;
  port: number;
  prefix: string;
  hasJobs: boolean;
  file?: string;
  started: number;
  awaitingAck: boolean;
  legacyId?: string;
};
type Output = { filename?: string; type?: string; subfolder?: string };
type History = {
  status?: string | { status_str?: string; messages?: unknown[] };
  execution_status?: unknown;
  outputs?: Record<string, { images?: Output[]; videos?: Output[] }>;
};

// Older builds may ignore a client UUID. Reconcile only the known ID
// or our opaque prefix. No other history or inputs go to the renderer.
type QueueEntry = [number, string, Record<string, { inputs?: { filename_prefix?: string } }>];
async function findLegacyJob(job: Job): Promise<'running' | 'queued' | History> {
  const knownId = job.legacyId ?? job.id;
  const prefix = appFolder + '/' + job.prefix;
  const queue = await json<{ queue_running: QueueEntry[]; queue_pending: QueueEntry[] }>(
    job.port,
    'queue',
  );
  for (const [phase, entries] of [
    ['running', queue.queue_running],
    ['queued', queue.queue_pending],
  ] as const) {
    const match = entries.find(
      ([, id, graph]) =>
        uuid.test(id) &&
        (id === knownId ||
          (job.awaitingAck && graph?.[outputNode]?.inputs?.filename_prefix === prefix)),
    );
    if (match) {
      job.legacyId = match[1];
      job.awaitingAck = false;
      return phase;
    }
  }
  // The job may have finished while the user was on another tool, or
  // between the initial history lookup and the queue snapshot.
  if (job.awaitingAck) {
    const recent = await json<Record<string, History & { prompt?: QueueEntry }>>(
      job.port,
      'history?max_items=32',
    );
    for (const [id, row] of Object.entries(recent)) {
      if (!uuid.test(id)) continue;
      const output = row.outputs?.[outputNode];
      const file = output?.images?.[0] ?? output?.videos?.[0];
      if (
        id === knownId ||
        row.prompt?.[2]?.[outputNode]?.inputs?.filename_prefix === prefix ||
        (file?.subfolder === appFolder && file.filename?.startsWith(job.prefix + '_'))
      ) {
        return row;
      }
    }
  } else {
    const result = await json<Record<string, History>>(job.port, 'history/' + knownId);
    if (result[knownId]) return result[knownId];
  }
  throw new ServiceError('unknownJob');
}

function names(field: unknown[] | undefined): string[] {
  const values = Array.isArray(field?.[0])
    ? field[0]
    : (field?.[1] as { options?: unknown })?.options;
  return Array.isArray(values) ? values.filter((x): x is string => typeof x === 'string') : [];
}

function fail(e: unknown) {
  return error(e instanceof ServiceError ? e.code : 'offline');
}

// Limit the response before allocating IPC buffers. Never follow a redirect
// from a loopback service or attach the app's account cookies or API keys.
async function request(
  port: number,
  path: string,
  body?: FormData | string,
  limit = 2 * 1024 * 1024,
) {
  const response = await fetch('http://127.0.0.1:' + port + '/api/' + path, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(body || path.startsWith('view?') ? 45_000 : 6000),
    ...(body !== undefined
      ? {
          method: 'POST',
          body,
          ...(typeof body === 'string' ? { headers: { 'Content-Type': 'application/json' } } : {}),
        }
      : {}),
  });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    if (path === 'prompt' && response.status >= 400 && response.status < 500)
      throw new ServiceError('failed');
    if (path === 'prompt' || (response.status !== 404 && /^(jobs\/|history[/?]|queue$)/.test(path)))
      throw new ServiceError('offline');
    throw new ServiceError(response.status === 404 ? 'unknownJob' : 'failed');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw new ServiceError('offline');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks, size);
}
async function json<T>(port: number, path: string, body?: FormData | string): Promise<T> {
  return JSON.parse((await request(port, path, body)).toString()) as T;
}

async function probe(port: number, mode: WanMode): Promise<Engine> {
  const stats = await json<{
    system: { comfyui_version: string };
    devices: { type: string; vram_total: number }[];
  }>(port, 'system_stats');
  if (typeof stats.system?.comfyui_version !== 'string' || !Array.isArray(stats.devices))
    throw new ServiceError('incompatible');
  const nodes = requiredNodes(mode);
  const info: Record<string, NodeInfo> = {};
  await Promise.all(
    nodes.map(async (name) => {
      const obj = await json<Record<string, NodeInfo>>(port, 'object_info/' + name);
      if (!obj[name]?.input?.required) throw new ServiceError('incompatible');
      info[name] = obj[name];
    }),
  );
  const inputs = (k: string) => info[k]?.input?.required;
  const choices = {
    diffusion_models: names(inputs('UNETLoader')?.unet_name),
    text_encoders: names(inputs('CLIPLoader')?.clip_name),
    audio_encoders: names(inputs('AudioEncoderLoader')?.audio_encoder_name),
    vae: names(inputs('VAELoader')?.vae_name),
  };
  if (!names(inputs('CLIPLoader')?.type).includes('wan')) throw new ServiceError('incompatible');
  const missing = weightsFor(mode).filter((w) => !choices[w.folder].includes(w.name));
  const device = stats.devices[0];
  const [major, minor] = stats.system.comfyui_version.split('.').map(Number);
  return {
    port,
    hasJobs: major > 0 || minor >= 50,
    dynamicCodec: inputs('SaveVideo')?.format?.[0] === 'COMFY_DYNAMICCOMBO_V3',
    status: {
      engine: 'ready',
      port,
      cancellable: major > 0 || minor >= 50,
      device: device?.type,
      ramGB: memoryGB(totalmem()),
      gpuGB:
        device?.type === 'mps' || !device?.vram_total ? undefined : memoryGB(device.vram_total),
      missing: missing.map((w) => w.name),
      downloadBytes: missing.reduce((n, w) => n + w.size, 0),
    },
  };
}

async function find(mode: WanMode): Promise<Engine> {
  let incompatible = false;
  let candidate: Engine | undefined;
  for (const port of [8188, 8000]) {
    try {
      const engine = await probe(port, mode);
      if (!engine.status.missing.length) return engine;
      candidate ??= engine;
    } catch (e) {
      if (e instanceof ServiceError) incompatible = true;
    }
  }
  if (candidate) return candidate;
  throw new ServiceError(incompatible ? 'incompatible' : 'offline');
}

async function upload(port: number, media: WanMedia, extension: string): Promise<string> {
  const name = randomUUID() + '.' + extension;
  const form = new FormData();
  form.set('image', new Blob([new Uint8Array(media.data)], { type: media.mime }), name);
  form.set('type', 'input');
  form.set('subfolder', appFolder);
  const file = await json<Output & { name: string }>(port, 'upload/image', form);
  if (file.name !== name || file.subfolder !== appFolder || file.type !== 'input')
    throw new ServiceError('failed');
  return appFolder + '/' + name;
}

/** One job per app instance. Remember only the most recent, locally submitted
 * ID and accept only its fixed output node and opaque filename prefix. */
export class WanEngine {
  private job?: Job;
  private readonly inspected = new Map<WanMode, WanStatus>();
  private readonly latestInspection = new Map<WanMode, symbol>();
  private starting?: Promise<WanResult<string>>;

  async current() {
    // A user returning to Tools during an upload should also recover the job.
    await this.starting;
    return this.job
      ? {
          id: this.job.id,
          mode: this.job.mode,
          cancellable: this.job.hasJobs,
          settings: this.job.settings,
        }
      : null;
  }

  async inspect(mode: WanMode): Promise<WanResult<WanStatus>> {
    if (!isWanMode(mode)) return error('invalid');
    const inspection = Symbol(mode);
    this.latestInspection.set(mode, inspection);
    this.inspected.delete(mode);
    try {
      const { status } = await find(mode);
      if (this.latestInspection.get(mode) !== inspection) return error('busy');
      this.inspected.set(mode, { ...status, missing: [...status.missing] });
      return ok(status);
    } catch (e) {
      if (this.latestInspection.get(mode) !== inspection) return error('busy');
      return ok({
        engine: e instanceof ServiceError && e.code === 'incompatible' ? 'incompatible' : 'offline',
        ramGB: memoryGB(totalmem()),
        missing: weightsFor(mode).map((m) => m.name),
        downloadBytes: weightsFor(mode).reduce((n, m) => n + m.size, 0),
      });
    }
  }

  // The trusted native folder picker repeats the actual model, size and
  // file list from main. The renderer cannot add or swap catalog entries.
  downloadPlan(mode: WanMode, files: string[]) {
    const snapshot = this.inspected.get(mode);
    if (
      !snapshot ||
      !files.length ||
      files.length !== snapshot.missing.length ||
      files.some((file, i) => file !== snapshot.missing[i])
    )
      return null;
    const label =
      'Wan 2.2 ' +
      wanLabels[mode] +
      ' · ' +
      new Intl.NumberFormat(undefined, {
        style: 'unit',
        unit: 'gigabyte',
        maximumFractionDigits: 1,
      }).format(snapshot.downloadBytes / 1e9);
    return { files: [...snapshot.missing], label };
  }

  startInspected(raw: unknown, port: unknown): Promise<WanResult<string>> {
    if (!isWanRequest(raw) || (port !== 8188 && port !== 8000))
      return Promise.resolve(error('invalid'));
    const snapshot = this.inspected.get(raw.mode);
    if (!snapshot || snapshot.port !== port || snapshot.missing.length)
      return Promise.resolve(error('offline'));
    return this.start(raw, port);
  }

  async start(raw: unknown, expectedPort?: 8188 | 8000): Promise<WanResult<string>> {
    if (!isWanRequest(raw)) return error('invalid');
    if (this.starting || (this.job && !this.job.file)) return error('busy');
    this.starting = this.submit(raw, expectedPort);
    try {
      return await this.starting;
    } finally {
      this.starting = undefined;
    }
  }

  private async submit(raw: WanRequest, expectedPort?: 8188 | 8000): Promise<WanResult<string>> {
    try {
      // Recheck the inspected recipient. Never switch installations after
      // the user chose media, even when the other server is ready.
      const { port, dynamicCodec, status, hasJobs } = await (expectedPort
        ? probe(expectedPort, raw.mode)
        : find(raw.mode));
      if (status.missing.length) return error('missing');
      const prefix = randomUUID();
      const image = raw.image
        ? await upload(port, raw.image, imageTypes.get(raw.image.mime)!)
        : undefined;
      const audio = raw.audio
        ? await upload(port, raw.audio, audioTypes.get(raw.audio.mime)!)
        : undefined;
      const prompt = buildWanWorkflow({
        request: raw,
        image,
        audio,
        dynamicCodec,
        prefix: appFolder + '/' + prefix,
      });
      // ComfyUI accepts a client-generated prompt ID. If the POST response
      // is lost, look up that exact ID rather than enqueueing a second job.
      let id: string = randomUUID();
      let awaitingAck = true;
      try {
        const result = await json<{ prompt_id: string }>(
          port,
          'prompt',
          JSON.stringify({ prompt, prompt_id: id }),
        );
        if (typeof result?.prompt_id === 'string' && uuid.test(result.prompt_id)) {
          // Legacy servers can assign their own ID.
          id = result.prompt_id;
          awaitingAck = false;
        }
      } catch (e) {
        if (e instanceof ServiceError && e.code === 'failed') return error('failed');
      }
      this.job = {
        port,
        mode: raw.mode,
        settings: { ratio: raw.ratio, seconds: raw.seconds, quality: raw.quality },
        prefix,
        hasJobs,
        id,
        awaitingAck,
        started: Date.now(),
      };
      return ok(id);
    } catch (e) {
      return fail(e);
    }
  }

  async poll(id: string): Promise<WanResult<'queued' | 'running' | 'done'>> {
    const job = this.job;
    if (!job || job.id !== id) return error('unknownJob');
    if (job.file) return ok('done');
    try {
      let row: History;
      if (job.hasJobs) {
        row = await json<History>(job.port, 'jobs/' + id);
        job.awaitingAck = false;
        if (row.status === 'pending') return ok('queued');
        if (row.status === 'in_progress') return ok('running');
      } else {
        const historyId = job.legacyId ?? id;
        const result = await json<Record<string, History>>(job.port, 'history/' + historyId);
        if (result[historyId]) row = result[historyId];
        else {
          if (!job.awaitingAck && Date.now() - job.started < 2 * 60 * 60 * 1000)
            return ok('running');
          const recovered = await findLegacyJob(job);
          if (typeof recovered === 'string') return ok(recovered);
          row = recovered;
        }
      }
      if (
        row.status !== 'completed' &&
        (typeof row.status !== 'object' || row.status?.status_str !== 'success')
      ) {
        const details = JSON.stringify(row.execution_status ?? row.status ?? '');
        throw new ServiceError(
          /out of memory|outofmemory|insufficient memory/i.test(details) ? 'memory' : 'failed',
        );
      }
      const result = row.outputs?.[outputNode];
      const out = result?.images?.[0] ?? result?.videos?.[0];
      if (
        out?.type !== 'output' ||
        out.subfolder !== appFolder ||
        typeof out.filename !== 'string' ||
        !out.filename.startsWith(job.prefix + '_') ||
        !/^[a-zA-Z0-9_-]+\.mp4$/.test(out.filename)
      )
        throw new ServiceError('failed');
      job.file = out.filename;
      return ok('done');
    } catch (e) {
      if (e instanceof ServiceError) {
        if (e.code === 'offline') return error('offline');
        if (e.code === 'unknownJob' && job.awaitingAck && Date.now() - job.started < 30_000)
          return ok('queued');
        if (this.job === job) this.job = undefined;
      }
      return fail(e);
    }
  }

  forget(id: string) {
    // Closing a failed MP4 retrieval is safe only after actual completion.
    // A disconnected or older server can still be running the prompt.
    if (this.job?.id === id && this.job.file) this.job = undefined;
  }

  async cancel(id: string): Promise<WanResult<boolean>> {
    const job = this.job;
    if (!job || job.id !== id || job.file) return error('unknownJob');
    if (!job.hasJobs) return error('incompatible');
    try {
      const result = await json<{ cancelled: boolean }>(job.port, 'jobs/' + id + '/cancel', '{}');
      if (result.cancelled && this.job === job) this.job = undefined;
      return ok(Boolean(result.cancelled));
    } catch (e) {
      if (e instanceof ServiceError && e.code === 'unknownJob' && this.job === job)
        this.job = undefined;
      return fail(e);
    }
  }

  async video(id: string): Promise<WanResult<Uint8Array>> {
    if (!this.job || this.job.id !== id || !this.job.file) return error('unknownJob');
    try {
      const query = new URLSearchParams({
        filename: this.job.file,
        subfolder: appFolder,
        type: 'output',
      });
      const bytes = await request(this.job.port, 'view?' + query, undefined, maxVideo);
      if (bytes.length < 16 || bytes.toString('ascii', 4, 8) !== 'ftyp') return error('failed');
      return ok(new Uint8Array(bytes));
    } catch (e) {
      return fail(e);
    }
  }
}
