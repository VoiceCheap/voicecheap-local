/** Only typed video jobs cross the bridge. No arbitrary workflow, URL or file path. */
export const wanLabels = {
  clip: 'TI2V 5B',
  portrait: 'S2V 14B',
  'max-text': 'T2V A14B',
  'max-image': 'I2V A14B',
} as const;
export type WanMode = keyof typeof wanLabels;
export function isWanMode(mode: unknown): mode is WanMode {
  return typeof mode === 'string' && Object.hasOwn(wanLabels, mode);
}
export const isWanMax = (mode: WanMode) => mode === 'max-text' || mode === 'max-image';
export type WanRatio = 'landscape' | 'portrait' | 'square';
export function wanDimensions({
  mode,
  ratio,
  quality,
}: Pick<WanRequest, 'mode' | 'ratio' | 'quality'>) {
  // The 5B VAE needs a larger canvas to keep small subjects recognizable.
  const [width, height, square] = isWanMax(mode)
    ? [1280, 720, 960]
    : quality
      ? [832, 480, 640]
      : mode === 'clip'
        ? [640, 352, 480]
        : [448, 256, 384];
  if (ratio === 'square') return [square, square];
  return ratio === 'portrait' ? [height, width] : [width, height];
}
export type WanMedia = { mime: string; data: Uint8Array };
export interface WanRequest {
  mode: WanMode;
  prompt: string;
  ratio: WanRatio;
  seconds: 1 | 2 | 4;
  quality?: boolean;
  image?: WanMedia;
  audio?: WanMedia;
  consent?: boolean;
}

export const WAN_MAX_IMAGE = 12 * 1024 * 1024;
export const WAN_MAX_AUDIO = 24 * 1024 * 1024;
export const WAN_MODEL_ORIGIN = 'https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged';
export const WAN_COMFY_GUIDE = 'https://docs.comfy.org/installation/system_requirements';
export type WanError =
  | 'offline'
  | 'incompatible'
  | 'missing'
  | 'invalid'
  | 'busy'
  | 'failed'
  | 'memory'
  | 'disk'
  | 'folder'
  | 'conflict'
  | 'downloadFailed'
  | 'unknownJob';
export interface WanStatus {
  engine: 'ready' | 'offline' | 'incompatible';
  port?: number;
  device?: string;
  ramGB: number;
  gpuGB?: number;
  cancellable?: boolean;
  missing: string[];
  downloadBytes: number;
}
export interface WanDownload {
  mode?: WanMode;
  state: 'idle' | 'choosing' | 'downloading' | 'done' | 'error';
  received: number;
  total: number;
  error?: WanError;
}
export type WanResult<T> = { ok: true; value: T } | { ok: false; error: WanError };
export interface WanJob {
  id: string;
  mode: WanMode;
  cancellable: boolean;
  settings: Pick<WanRequest, 'ratio' | 'seconds' | 'quality'>;
}
export interface WanBridge {
  current(): Promise<WanJob | null>;
  inspect(mode: WanMode): Promise<WanResult<WanStatus>>;
  install(mode: WanMode, files: string[]): Promise<WanResult<WanDownload>>;
  download(): Promise<WanDownload>;
  cancelDownload(): Promise<void>;
  start(request: WanRequest, port: number): Promise<WanResult<string>>;
  poll(job: string): Promise<WanResult<'queued' | 'running' | 'done'>>;
  forget(job: string): Promise<void>;
  cancel(job: string): Promise<WanResult<boolean>>;
  video(job: string): Promise<WanResult<Uint8Array>>;
}
