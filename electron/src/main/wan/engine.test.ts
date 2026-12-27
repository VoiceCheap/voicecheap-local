import { afterEach, describe, expect, it, vi } from 'vitest';
import { WanEngine, isWanRequest } from './engine';
import { wanWeights, weightsFor } from './catalog';
import { buildWanWorkflow, outputNode } from './workflow';
import type { WanRequest } from '../../shared/wan';

const id = '4209fdca-4e42-4b54-b8df-335f42a2b125';
const image = { mime: 'image/png', data: new Uint8Array([3, 5]) };
const audio = { mime: 'audio/wav', data: new Uint8Array([1, 0]) };
const clip: WanRequest = { mode: 'clip', prompt: 'A landscape', seconds: 1, ratio: 'landscape' };
const portrait: WanRequest = { ...clip, mode: 'portrait', prompt: '', audio, image, consent: true };
const outputBytes = new Uint8Array([
  0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0,
]);
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function fixture({ version = '0.50.0', missing = '', omit = '', port = 8188 } = {}) {
  const service = {
    port,
    flow: null as ReturnType<typeof buildWanWorkflow> | null,
    state: 'pending',
    history: false,
    filename: '',
    uploadMismatch: false,
    posted: [] as string[],
    data: outputBytes,
    noConnection: false,
    loseAck: false,
    rejectPrompt: false,
  };
  const network = vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    expect(u.hostname).toBe('127.0.0.1');
    expect(init?.credentials).toBe('omit');
    expect(init?.redirect).toBe('error');
    expect(u.protocol).toBe('http:');
    if (+u.port !== service.port || service.noConnection) throw new Error('offline');
    const path = u.pathname.slice(5);
    if (init?.method === 'POST') service.posted.push(path);
    if (path === 'system_stats')
      return response({
        system: { comfyui_version: version },
        devices: [{ type: 'mps', vram_total: 51539607552 }],
      });
    if (path.startsWith('object_info/')) {
      const name = path.split('/')[1];
      if (name === omit) return response({});
      const options = Object.values(wanWeights)
        .map((w) => w.name)
        .filter((n) => n !== missing);
      const required = {
        unet_name: [options],
        clip_name: [options],
        vae_name: [options],
        type: [['wan']],
        audio_encoder_name: ['COMBO', { options }],
        format: ['COMFY_DYNAMICCOMBO_V3'],
      };
      return response({ [name]: { input: { required } } });
    }
    if (path === 'upload/image') {
      const form = init?.body as FormData;
      const file = form.get('image') as File;
      return response({
        name: service.uploadMismatch ? 'another.png' : file.name,
        subfolder: form.get('subfolder'),
        type: form.get('type'),
      });
    }
    if (path === 'prompt') {
      service.flow = JSON.parse(String(init?.body)).prompt;
      if (service.loseAck) throw new Error('dropped response');
      if (service.rejectPrompt) return new Response(null, { status: 400 });
      return response({ prompt_id: id });
    }
    if (path === 'jobs/' + id + '/cancel') return response({ cancelled: true });
    if (path === 'jobs/' + id || path === 'history/' + id) {
      const prefix = String(service.flow![outputNode].inputs.filename_prefix).split('/')[1];
      const file = {
        filename: service.filename || prefix + '_00001_.mp4',
        type: 'output',
        subfolder: 'VoiceCheapStudio',
      };
      const outputs = { [outputNode]: { images: [file] } };
      if (path.startsWith('history/'))
        return response(
          service.history ? { [id]: { outputs, status: { status_str: 'success' } } } : {},
        );
      return response({
        status: service.state,
        outputs,
        execution_status: service.state === 'failed' ? 'OutOfMemoryError' : undefined,
      });
    }
    if (path === 'view') return new Response(service.data);
    throw new Error('unexpected path ' + path);
  });
  vi.stubGlobal('fetch', network);
  return { engine: new WanEngine(), service, network };
}

afterEach(() => vi.unstubAllGlobals());

describe('local Wan workflows', () => {
  it.each(['max-text', 'max-image'] as const)(
    'uses only the selected %s pair, sharing both encoders on disk',
    async (mode) => {
      const [high, low] =
        mode === 'max-image'
          ? [wanWeights.imageHigh, wanWeights.imageLow]
          : [wanWeights.textHigh, wanWeights.textLow];
      expect(weightsFor(mode)).toEqual([high, low, wanWeights.text, wanWeights.vae21]);
      expect(weightsFor('clip')).not.toContain(high);
      expect(weightsFor('portrait')).not.toContain(low);
      const { engine, service } = fixture({ missing: low.name });
      expect(await engine.inspect(mode)).toMatchObject({
        value: { engine: 'ready', missing: [low.name], downloadBytes: low.size },
      });
      expect(engine.downloadPlan(mode, [low.name])?.label).toContain(
        mode === 'max-image' ? 'I2V A14B' : 'T2V A14B',
      );
      expect(engine.downloadPlan(mode, [high.name])).toBeNull();
      expect(
        await engine.start({ ...clip, mode, ...(mode === 'max-image' ? { image } : {}) }),
      ).toMatchObject({ error: 'missing' });
      expect(service.posted).toEqual([]);
    },
  );

  it('rejects invalid variant and media combinations before sending anything', async () => {
    const { engine, network } = fixture();
    for (const raw of [
      { ...clip, mode: 'max-text', prompt: ' ' },
      { ...clip, mode: 'max-text', image },
      { ...clip, mode: 'max-text', audio },
      { ...clip, mode: 'max-image' },
      { ...clip, mode: 'max-image', image, audio },
      { ...clip, mode: 'max' },
    ])
      expect(await engine.start(raw)).toMatchObject({ error: 'invalid' });
    expect(network).not.toHaveBeenCalled();
  });

  it.each(['max-text', 'max-image'] as const)(
    'continues %s on the low-noise expert at the same step without reseeding',
    async (mode) => {
      const { engine, service } = fixture({ omit: 'KSampler' });
      const withImage = mode === 'max-image';
      const req: WanRequest = {
        ...clip,
        mode,
        seconds: 4,
        ratio: 'portrait',
        ...(withImage ? { image, prompt: '' } : {}),
      };
      await engine.inspect(mode);
      expect(await engine.startInspected(req, 8188)).toEqual({ ok: true, value: id });
      expect(service.posted).toEqual(withImage ? ['upload/image', 'prompt'] : ['prompt']);
      const graph = service.flow!;
      const prefix = withImage ? 'wan2.2_i2v_' : 'wan2.2_t2v_';
      expect(graph['1'].inputs.unet_name).toBe(prefix + 'high_noise_14B_fp8_scaled.safetensors');
      expect(graph['20'].inputs.unet_name).toBe(prefix + 'low_noise_14B_fp8_scaled.safetensors');
      expect(graph['2'].inputs.vae_name).toBe(wanWeights.vae21.name);
      expect(graph['12']).toMatchObject({
        class_type: withImage ? 'WanImageToVideo' : 'EmptyHunyuanLatentVideo',
        inputs: { width: 720, height: 1280, length: 65 },
      });
      if (withImage) expect(graph['12'].inputs.start_image).toEqual(['7', 0]);
      const conditioning = {
        positive: withImage ? ['12', 0] : ['5', 0],
        negative: withImage ? ['12', 1] : ['6', 0],
        steps: 20,
        cfg: 3.5,
        sampler_name: 'euler',
        scheduler: 'simple',
      };
      expect(graph['13']).toMatchObject({
        class_type: 'KSamplerAdvanced',
        inputs: {
          ...conditioning,
          model: ['4', 0],
          add_noise: 'enable',
          start_at_step: 0,
          end_at_step: 10,
          return_with_leftover_noise: 'enable',
          latent_image: ['12', withImage ? 2 : 0],
        },
      });
      expect(graph['22']).toMatchObject({
        class_type: 'KSamplerAdvanced',
        inputs: {
          ...conditioning,
          model: ['21', 0],
          add_noise: 'disable',
          start_at_step: 10,
          end_at_step: 20,
          return_with_leftover_noise: 'disable',
          latent_image: ['13', 0],
        },
      });
      expect(graph['14'].inputs.samples).toEqual(['22', 0]);
      expect(graph['15'].inputs.fps).toBe(16);
      expect(graph['19'].inputs.length).toBe(64);
      expect((await engine.current())?.mode).toBe(mode);
    },
  );

  it('requires Max nodes only for the selected mode', async () => {
    for (const omit of ['KSamplerAdvanced', 'WanImageToVideo']) {
      const { engine, service } = fixture({ omit });
      expect(await engine.inspect('max-image')).toMatchObject({
        value: { engine: 'incompatible' },
      });
      expect(await engine.inspect('clip')).toMatchObject({ value: { engine: 'ready' } });
      expect(service.posted).toEqual([]);
    }
  });
  it('uses the larger preview size for 5B without increasing the 14B footprint', () => {
    const options = { prefix: 'test', dynamicCodec: true };
    const landscape = buildWanWorkflow({ ...options, request: clip });
    const vertical = buildWanWorkflow({ ...options, request: { ...clip, ratio: 'portrait' } });
    const talking = buildWanWorkflow({
      ...options,
      request: { ...portrait, ratio: 'square', quality: false },
      image: 'actor.png',
      audio: 'voice.wav',
    });
    expect(landscape['12'].inputs).toMatchObject({ width: 640, height: 352 });
    expect(vertical['12'].inputs).toMatchObject({ width: 352, height: 640 });
    expect(talking['12'].inputs).toMatchObject({ width: 384, height: 384 });
  });
  it('generates exactly the requested number of frames for both paths and every duration', () => {
    for (const mode of ['clip', 'portrait'] as const)
      for (const seconds of [1, 2, 4] as const)
        for (const ratio of ['square', 'landscape', 'portrait'] as const) {
          const talking = mode === 'portrait';
          const request = { ...(talking ? portrait : clip), seconds, ratio, quality: true };
          const graph = buildWanWorkflow({
            request,
            image: talking ? 'actor.png' : undefined,
            audio: talking ? 'voice.wav' : undefined,
            prefix: 'test',
            dynamicCodec: false,
          });
          const fps = talking ? 16 : 24;
          expect(graph['12'].inputs.length).toBe(seconds * fps + 1);
          expect(Number(graph['12'].inputs.height) % 32).toBe(0);
          expect(Number(graph['12'].inputs.width) % 32).toBe(0);
          expect(graph['19'].inputs.length).toBe(seconds * fps);
          expect(graph['19'].inputs.batch_index).toBe(talking ? 3 : 0);
          expect(graph['15'].inputs.fps).toBe(fps);
          expect(graph['16'].inputs.codec).toBe('h264');
          expect(graph['15'].inputs.audio).toEqual(talking ? ['9', 0] : undefined);
          if (talking) expect(graph['9'].inputs.duration).toBe(seconds);
        }
  });
  it('requires portrait consent and typed inputs before any local transfer', async () => {
    const { engine, network } = fixture();
    for (const bad of [
      { ...portrait, consent: false },
      { ...portrait, image: null },
      { ...portrait, audio: undefined },
      { ...clip, prompt: ' ' },
      { ...clip, audio },
      { ...clip, image: { ...image, mime: 'image/svg+xml' } },
      { ...clip, ratio: '../path' },
      { ...clip, seconds: 10 },
      { ...clip, prompt: 'x'.repeat(1001) },
      null,
    ]) {
      expect(await engine.start(bad)).toEqual({ ok: false, error: 'invalid' });
    }
    expect(network).not.toHaveBeenCalled();
    expect(isWanRequest({ ...clip, prompt: '', image })).toBe(true);
  });
  it('detects the desktop port, the optional COMBO loader and only counts missing weights', async () => {
    const { engine, service } = fixture({ port: 8000, missing: wanWeights.speech.name });
    expect(await engine.inspect('portrait')).toMatchObject({
      ok: true,
      value: {
        port: 8000,
        missing: [wanWeights.speech.name],
        downloadBytes: wanWeights.speech.size,
      },
    });
    expect(await engine.start(portrait)).toEqual({ ok: false, error: 'missing' });
    expect(service.posted).toEqual([]);
    expect(weightsFor('clip')).not.toContain(wanWeights.speech);
  });
  it('ignores a stale inspection that completes after a newer discovery', async () => {
    const { engine, network } = fixture();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = network.getMockImplementation()!;
    network.mockImplementationOnce(async (url, init) => {
      await gate;
      return original(url, init);
    });
    const stale = engine.inspect('clip');
    expect(await engine.inspect('clip')).toMatchObject({ value: { engine: 'ready' } });
    release();
    expect(await stale).toEqual({ ok: false, error: 'busy' });
    expect(await engine.startInspected(clip, 8188)).toMatchObject({ ok: true });
  });
  it('keeps the active handle when closing an unfinished job on a legacy server', async () => {
    const { engine } = fixture({ version: '0.3.70' });
    await engine.start(clip);
    engine.forget(id);
    expect(await engine.start(clip)).toMatchObject({ error: 'busy' });
    expect(await engine.poll(id)).toMatchObject({ value: 'running' });
  });
  it('never sends inputs to an alternate installation until it is inspected', async () => {
    const { engine, service, network } = fixture();
    expect(await engine.startInspected(portrait, 8188)).toMatchObject({ error: 'offline' });
    await engine.inspect('portrait');
    service.port = 8000;
    network.mockClear();
    expect(await engine.startInspected(portrait, 8188)).toMatchObject({ error: 'offline' });
    expect(await engine.startInspected(portrait, 8000)).toMatchObject({ error: 'offline' });
    expect(await engine.startInspected(portrait, 8080)).toMatchObject({ error: 'invalid' });
    expect(network.mock.calls.every(([url]) => new URL(url).port === '8188')).toBe(true);
    expect(service.posted).toEqual([]);
    await engine.inspect('portrait');
    expect(await engine.startInspected(portrait, 8000)).toMatchObject({ ok: true });
  });
  it('uses the exact main-process inspection for the native model picker', async () => {
    const file = wanWeights.clip.name;
    const { engine } = fixture({ missing: file });
    expect(engine.downloadPlan('clip', [file])).toBeNull();
    const inspected = await engine.inspect('clip');
    if (!inspected.ok) throw Error(inspected.error);
    inspected.value.missing[0] = wanWeights.text.name;
    expect(engine.downloadPlan('clip', [wanWeights.text.name])).toBeNull();
    expect(engine.downloadPlan('clip', [file, file])).toBeNull();
    expect(engine.downloadPlan('portrait', [file])).toBeNull();
    expect(engine.downloadPlan('clip', [file])).toEqual({
      files: [file],
      label: expect.stringContaining('TI2V 5B'),
    });
  });
  it('distinguishes a stopped service from an incompatible service', async () => {
    const { engine, service } = fixture({ omit: 'WanSoundImageToVideo' });
    expect(await engine.inspect('portrait')).toMatchObject({ value: { engine: 'incompatible' } });
    service.noConnection = true;
    expect(await engine.inspect('portrait')).toMatchObject({ value: { engine: 'offline' } });
  });
  it('recovers the submitted UUID when the prompt acknowledgement is lost', async () => {
    const { engine, network, service } = fixture();
    service.loseAck = true;
    const result = await engine.start(clip);
    if (!result.ok) throw Error(result.error);
    const handle = result.value;
    expect(JSON.parse(String(network.mock.calls.at(-1)?.[1]?.body)).prompt_id).toBe(handle);
    network.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await engine.poll(handle)).toEqual({ ok: true, value: 'queued' });
    network.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await engine.poll(handle)).toMatchObject({ error: 'offline' });
    expect(await engine.start(clip)).toMatchObject({ error: 'busy' });
    network.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'in_progress' })));
    expect(await engine.poll(handle)).toEqual({ ok: true, value: 'running' });
    expect(network.mock.calls.at(-1)?.[0]).toContain('/jobs/' + handle);
    expect(service.posted).toEqual(['prompt']);
  });
  it('releases the slot when ComfyUI explicitly rejects the prompt', async () => {
    const { engine, service } = fixture();
    service.rejectPrompt = true;
    expect(await engine.start(clip)).toMatchObject({ error: 'failed' });
    expect(await engine.current()).toBeNull();
  });
  it('avoids transferring a file to a service with missing video nodes', async () => {
    const { engine, service } = fixture({ omit: 'WanSoundImageToVideo' });
    expect(await engine.start(portrait)).toEqual({ ok: false, error: 'incompatible' });
    expect(service.posted).toHaveLength(0);
  });
  it('locks concurrent starts and will only read MP4s of its own job', async () => {
    const { engine, service } = fixture();
    const a = engine.start(clip);
    const returning = engine.current();
    expect(await engine.start(clip)).toMatchObject({ error: 'busy' });
    expect(await a).toEqual({ ok: true, value: id });
    expect(await returning).toMatchObject({
      id,
      mode: 'clip',
      settings: { ratio: clip.ratio, seconds: clip.seconds },
    });
    expect(service.posted).toEqual(['prompt']);
    expect(service.flow!['7']).toBeUndefined();
    expect(service.flow!['16'].inputs['format.codec']).toBe('h264');
    expect(await engine.video(id)).toMatchObject({ error: 'unknownJob' });
    expect(await engine.poll(id)).toEqual({ ok: true, value: 'queued' });
    service.state = 'in_progress';
    expect(await engine.poll(id)).toEqual({ ok: true, value: 'running' });
    service.state = 'completed';
    expect(await engine.poll(id)).toEqual({ ok: true, value: 'done' });
    expect(await engine.video('../x')).toMatchObject({ error: 'unknownJob' });
    expect(await engine.video(id)).toEqual({ ok: true, value: outputBytes });
    service.data = new Uint8Array(20);
    expect(await engine.video(id)).toMatchObject({ error: 'failed' });
  });
  it('uploads both media with anonymous names and passes the voice to the final clip', async () => {
    const { engine, service } = fixture();
    expect(await engine.start(portrait)).toEqual({ ok: true, value: id });
    expect(service.posted).toEqual(['upload/image', 'upload/image', 'prompt']);
    expect(service.flow!['7'].inputs.image).toMatch(/^VoiceCheapStudio\/[\da-f-]+\.png$/);
    expect(service.flow!['8'].inputs.audio).toMatch(/^VoiceCheapStudio\/[\da-f-]+\.wav$/);
    expect(service.flow!['12'].inputs.ref_image).toEqual(['7', 0]);
    expect(service.flow!['12'].inputs.audio_encoder_output).toEqual(['11', 0]);
    expect(service.flow!['15'].inputs.audio).toEqual(['9', 0]);
    service.state = 'completed';
    service.filename = '../../elsewhere.mp4';
    expect(await engine.poll(id)).toMatchObject({ error: 'failed' });
    expect(await engine.current()).toBeNull();
  });
  it('refuses substituted input paths before queuing', async () => {
    const { engine, service } = fixture();
    service.uploadMismatch = true;
    expect(await engine.start({ ...clip, image })).toMatchObject({ error: 'failed' });
    expect(service.posted).toEqual(['upload/image']);
  });
  it('can reconnect, recover from memory errors and cancel only its own job', async () => {
    const { engine, service } = fixture();
    await engine.start(clip);
    service.noConnection = true;
    expect(await engine.poll(id)).toMatchObject({ error: 'offline' });
    expect((await engine.current())?.id).toBe(id);
    service.noConnection = false;
    service.state = 'failed';
    expect(await engine.poll(id)).toMatchObject({ error: 'memory' });
    await engine.start(clip);
    expect(await engine.cancel('other')).toMatchObject({ error: 'unknownJob' });
    expect(await engine.cancel(id)).toMatchObject({ value: true });
    expect(service.posted).toEqual(['prompt', 'prompt', 'jobs/' + id + '/cancel']);
    expect(await engine.current()).toBeNull();
  });
  it('unlocks generation if the current job disappeared during cancellation', async () => {
    const { engine, network } = fixture();
    await engine.start(clip);
    network.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await engine.cancel(id)).toMatchObject({ error: 'unknownJob' });
    expect(await engine.current()).toBeNull();
    expect(await engine.start(clip)).toMatchObject({ ok: true });
  });
  it('reconciles an unacknowledged legacy prompt using its exact output prefix', async () => {
    const { engine, service, network } = fixture({ version: '0.3.70' });
    service.loseAck = true;
    const r = await engine.start(clip);
    if (!r.ok) throw Error(r.error);
    network.mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          queue_running: [[1, '54fefaa4-dda3-4f82-ac79-0bf47a4c6240', {}]],
          queue_pending: [[2, id, service.flow]],
        }),
      ),
    );
    expect(await engine.poll(r.value)).toEqual({ ok: true, value: 'queued' });
    service.history = true;
    expect(await engine.poll(r.value)).toEqual({ ok: true, value: 'done' });
    expect(network.mock.calls.at(-1)?.[0]).toContain('/history/' + id);
    expect(service.posted).toEqual(['prompt']);
  });
  it('recovers completed legacy work by output prefix after a lost acknowledgement', async () => {
    const { engine, service, network } = fixture({ version: '0.3.70' });
    service.loseAck = true;
    const r = await engine.start(clip);
    if (!r.ok) throw Error(r.error);
    const prefix = String(service.flow![outputNode].inputs.filename_prefix).split('/')[1];
    const row = (name: string) => ({
      status: { status_str: 'success' },
      outputs: {
        [outputNode]: {
          images: [
            { type: 'output', subfolder: 'VoiceCheapStudio', filename: name + '_00001_.mp4' },
          ],
        },
      },
    });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    try {
      network
        .mockResolvedValueOnce(new Response('{}'))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ queue_running: [], queue_pending: [] })),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              '54fefaa4-dda3-4f82-ac79-0bf47a4c6240': row('other'),
              [id]: row(prefix),
            }),
          ),
        );
      expect(await engine.poll(r.value)).toEqual({ ok: true, value: 'done' });
      expect(network.mock.calls.at(-1)?.[0]).toContain('/history?max_items=32');
      expect(await engine.video(r.value)).toEqual({ ok: true, value: outputBytes });
    } finally {
      clock.mockRestore();
    }
  });
  it('does not release an acknowledged legacy job after two hours while it is still queued', async () => {
    const { engine, service, network } = fixture({ version: '0.3.70' });
    await engine.start(clip);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * 60 * 60 * 1000);
    try {
      network
        .mockResolvedValueOnce(new Response('{}'))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ queue_running: [], queue_pending: [[1, id, {}]] })),
        );
      expect(await engine.poll(id)).toEqual({ ok: true, value: 'queued' });
      expect(await engine.start(clip)).toMatchObject({ error: 'busy' });
      service.history = true;
      expect(await engine.poll(id)).toEqual({ ok: true, value: 'done' });
    } finally {
      clock.mockRestore();
    }
  });
  it('releases the slot after a short grace period for an absent legacy prompt', async () => {
    const { engine, service, network } = fixture({ version: '0.3.70' });
    service.loseAck = true;
    const r = await engine.start(clip);
    if (!r.ok) throw Error(r.error);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31_000);
    try {
      network
        .mockResolvedValueOnce(new Response('{}'))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ queue_running: [], queue_pending: [] })),
        )
        .mockResolvedValueOnce(new Response('{}'));
      expect(await engine.poll(r.value)).toMatchObject({ error: 'unknownJob' });
      expect(await engine.current()).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });
  it('uses history on legacy ComfyUI without interrupting unrelated work', async () => {
    const { engine, service } = fixture({ version: '0.3.70' });
    await engine.start({ ...clip, image });
    expect(service.flow!['12'].inputs.start_image).toEqual(['7', 0]);
    expect(await engine.cancel(id)).toMatchObject({ error: 'incompatible' });
    expect(await engine.poll(id)).toMatchObject({ value: 'running' });
    service.history = true;
    expect(await engine.poll(id)).toMatchObject({ value: 'done' });
    expect(service.posted).toEqual(['upload/image', 'prompt']);
    engine.forget(id);
    expect(await engine.current()).toBeNull();
  });
});
