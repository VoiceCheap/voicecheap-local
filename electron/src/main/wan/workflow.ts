import { randomInt } from 'node:crypto';
import { isWanMax, wanDimensions, type WanMode, type WanRequest } from '../../shared/wan';
import { wanExperts, wanWeights } from './catalog';

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
export const outputNode = '16';
export const requiredNodes = (mode: WanMode) => [
  'UNETLoader',
  'VAELoader',
  'CLIPLoader',
  'CLIPTextEncode',
  'ModelSamplingSD3',
  isWanMax(mode) ? 'KSamplerAdvanced' : 'KSampler',
  'VAEDecode',
  ...(mode === 'max-text' ? [] : ['LoadImage']),
  'ImageFromBatch',
  'CreateVideo',
  'SaveVideo',
  ...(mode === 'max-text'
    ? ['EmptyHunyuanLatentVideo']
    : mode === 'max-image'
      ? ['WanImageToVideo']
      : mode === 'clip'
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

// All paths use stock ComfyUI nodes. Only text, media names and bounded
// controls are variable. The renderer cannot supply a graph or an output path.
export function buildWanWorkflow({
  request,
  prefix,
  image,
  audio,
  dynamicCodec,
}: WorkflowInput): Graph {
  const talking = request.mode === 'portrait';
  const experts = wanExperts(request.mode);
  if (talking && (!image || !audio)) throw new Error('incomplete portrait');
  if (experts && ((request.mode === 'max-image') !== !!image || audio))
    throw new Error('invalid Max inputs');
  const [width, height] = wanDimensions(request);
  const fps = request.mode === 'clip' ? 24 : 16;
  const frames = fps * request.seconds;
  const dimensions = { width, height, length: frames + 1, batch_size: 1 };
  const flow: Graph = {};
  const add = (id: string, class_type: string, inputs: Record<string, unknown>) => {
    flow[id] = { class_type, inputs };
    return [id, 0];
  };
  const unet = add('1', 'UNETLoader', {
    unet_name: (experts?.high ?? (talking ? wanWeights.portrait : wanWeights.clip)).name,
    weight_dtype: 'default',
  });
  const vae = add('2', 'VAELoader', {
    vae_name: (request.mode === 'clip' ? wanWeights.vae22 : wanWeights.vae21).name,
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
  } else if (experts) {
    if (reference) {
      add('12', 'WanImageToVideo', {
        ...dimensions,
        positive,
        negative,
        vae,
        start_image: reference,
      });
    } else {
      add('12', 'EmptyHunyuanLatentVideo', dimensions);
    }
  } else {
    add('12', 'Wan22ImageToVideoLatent', {
      ...dimensions,
      vae,
      ...(reference ? { start_image: reference } : {}),
    });
  }
  const conditioned = talking || request.mode === 'max-image';
  const sampling = {
    scheduler: 'simple',
    steps: 20,
    positive: conditioned ? ['12', 0] : positive,
    negative: conditioned ? ['12', 1] : negative,
    latent_image: ['12', conditioned ? 2 : 0],
  };
  let samples;
  if (experts) {
    // Stock Wan 2.2 A14B workflow without acceleration LoRAs. The second
    // expert continues the same schedule from the first expert's latent.
    const low = add('20', 'UNETLoader', { unet_name: experts.low.name, weight_dtype: 'default' });
    const fineModel = add('21', 'ModelSamplingSD3', { model: low, shift: 8 });
    const common = { ...sampling, sampler_name: 'euler', cfg: 3.5 };
    const split = common.steps / 2;
    const coarse = add('13', 'KSamplerAdvanced', {
      ...common,
      model,
      add_noise: 'enable',
      noise_seed: randomInt(0x100000000),
      start_at_step: 0,
      end_at_step: split,
      return_with_leftover_noise: 'enable',
    });
    samples = add('22', 'KSamplerAdvanced', {
      ...common,
      model: fineModel,
      latent_image: coarse,
      add_noise: 'disable',
      noise_seed: 0,
      start_at_step: split,
      end_at_step: common.steps,
      return_with_leftover_noise: 'disable',
    });
  } else {
    samples = add('13', 'KSampler', {
      ...sampling,
      model,
      seed: randomInt(0x100000000),
      sampler_name: 'uni_pc',
      denoise: 1,
      cfg: talking ? 6 : 5,
    });
  }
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
