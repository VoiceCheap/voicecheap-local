import { randomInt } from 'node:crypto';
import { wanDimensions, type WanMode, type WanRequest } from '../../shared/wan';
import { wanWeights } from './catalog';

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
export const outputNode = '16';
export const requiredNodes = (mode: WanMode) => [
  'UNETLoader',
  'VAELoader',
  'CLIPLoader',
  'CLIPTextEncode',
  'ModelSamplingSD3',
  'KSampler',
  'VAEDecode',
  'LoadImage',
  'ImageFromBatch',
  'CreateVideo',
  'SaveVideo',
  ...(mode === 'clip'
    ? ['Wan22ImageToVideoLatent']
    : [
        'LoadAudio',
        'AudioEncoderLoader',
        'AudioEncoderEncode',
        'WanSoundImageToVideo',
        'TrimAudioDuration',
        'LatentConcat',
        'LatentCut',
      ]),
];

interface WorkflowInput {
  request: WanRequest;
  prefix: string;
  image?: string;
  audio?: string;
  dynamicCodec: boolean;
}

// Both paths use the stock ComfyUI nodes. Only text, media names and bounded
// controls are variable. The renderer cannot supply a graph or an output path.
export function buildWanWorkflow({
  request,
  prefix,
  image,
  audio,
  dynamicCodec,
}: WorkflowInput): Graph {
  const talking = request.mode === 'portrait';
  if (talking && (!image || !audio)) throw new Error('incomplete portrait');
  const [width, height] = wanDimensions(request.ratio, request.quality);
  const fps = talking ? 16 : 24;
  const frames = fps * request.seconds;
  const dimensions = { width, height, length: frames + 1, batch_size: 1 };
  const flow: Graph = {};
  const add = (id: string, class_type: string, inputs: Record<string, unknown>) => {
    flow[id] = { class_type, inputs };
    return [id, 0];
  };
  const unet = add('1', 'UNETLoader', {
    unet_name: (talking ? wanWeights.portrait : wanWeights.clip).name,
    weight_dtype: 'default',
  });
  const vae = add('2', 'VAELoader', {
    vae_name: (talking ? wanWeights.vae21 : wanWeights.vae22).name,
  });
  const clip = add('3', 'CLIPLoader', { clip_name: wanWeights.text.name, type: 'wan' });
  const model = add('4', 'ModelSamplingSD3', { model: unet, shift: 8 });
  const positive = add('5', 'CLIPTextEncode', {
    clip,
    text:
      request.prompt.trim() ||
      (talking
        ? 'A person speaking naturally to camera, steady framing, subtle expressions.'
        : 'Gentle natural movement, subtle camera motion, consistent subject and composition.'),
  });
  const negative = add('6', 'CLIPTextEncode', {
    clip,
    text: 'blurry, distorted, watermark, subtitles, low resolution, frozen frame',
  });
  const reference = image ? add('7', 'LoadImage', { image }) : undefined;
  let speech;
  if (talking) {
    const source = add('8', 'LoadAudio', { audio });
    speech = add('9', 'TrimAudioDuration', {
      audio: source,
      start_index: 0,
      duration: request.seconds,
    });
    const encoder = add('10', 'AudioEncoderLoader', { audio_encoder_name: wanWeights.speech.name });
    const features = add('11', 'AudioEncoderEncode', { audio_encoder: encoder, audio: speech });
    add('12', 'WanSoundImageToVideo', {
      ...dimensions,
      positive,
      negative,
      vae,
      ref_image: reference,
      audio_encoder_output: features,
    });
  } else {
    add('12', 'Wan22ImageToVideoLatent', {
      ...dimensions,
      vae,
      ...(reference ? { start_image: reference } : {}),
    });
  }
  const samples = add('13', 'KSampler', {
    model,
    seed: randomInt(0x100000000),
    sampler_name: 'uni_pc',
    scheduler: 'simple',
    denoise: 1,
    steps: 20,
    cfg: talking ? 6 : 5,
    positive: talking ? ['12', 0] : positive,
    negative: talking ? ['12', 1] : negative,
    latent_image: ['12', talking ? 2 : 0],
  });
  // S2V needs three frames of decoding context, which are removed again
  // before muxing. The extra endpoint frame from the VAE is also trimmed.
  let decoded = samples;
  if (talking) {
    const first = add('17', 'LatentCut', { samples, dim: 't', index: 0, amount: 1 });
    decoded = add('18', 'LatentConcat', { samples1: first, samples2: samples, dim: 't' });
  }
  const decodedImages = add('14', 'VAEDecode', { samples: decoded, vae });
  const images = add('19', 'ImageFromBatch', {
    image: decodedImages,
    batch_index: talking ? 3 : 0,
    length: frames,
  });
  const video = add('15', 'CreateVideo', { images, fps, ...(speech ? { audio: speech } : {}) });
  add(outputNode, 'SaveVideo', {
    video,
    filename_prefix: prefix,
    format: 'mp4',
    [dynamicCodec ? 'format.codec' : 'codec']: 'h264',
  });
  return flow;
}
