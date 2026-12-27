import type { WanMode } from '../../shared/wan';

export const WAN_REVISION = '5df3a4a3ed0628002308022198249dbbbd045d09';
export interface WanWeight {
  folder: 'diffusion_models' | 'text_encoders' | 'vae' | 'audio_encoders';
  name: string;
  size: number;
  sha256: string;
}

// Apache-2.0 weights from Comfy-Org/Wan_2.2_ComfyUI_Repackaged. No executable files.
export const wanWeights = {
  speech: {
    folder: 'audio_encoders',
    name: 'wav2vec2_large_english_fp16.safetensors',
    size: 630997322,
    sha256: 'f0017a43ea57ef6b3d4866be607844bbd8cada6d30966f7d70044ed0d63d3f9e',
  },
  portrait: {
    folder: 'diffusion_models',
    name: 'wan2.2_s2v_14B_fp8_scaled.safetensors',
    size: 16394832474,
    sha256: '140e75af5534ac3d91e710d9df756f7032addd64b341ba2c1c70e3e6da9aa216',
  },
  clip: {
    folder: 'diffusion_models',
    name: 'wan2.2_ti2v_5B_fp16.safetensors',
    size: 9999658848,
    sha256: '456f901338bd9eadbded3828b819109a9b68e8a525ca5cf8d0049a69fcfeca1e',
  },
  text: {
    folder: 'text_encoders',
    name: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
    size: 6735906897,
    sha256: 'c3355d30191f1f066b26d93fba017ae9809dce6c627dda5f6a66eaa651204f68',
  },
  vae22: {
    folder: 'vae',
    name: 'wan2.2_vae.safetensors',
    size: 1409400960,
    sha256: 'e40321bd36b9709991dae2530eb4ac303dd168276980d3e9bc4b6e2b75fed156',
  },
  vae21: {
    folder: 'vae',
    name: 'wan_2.1_vae.safetensors',
    size: 253815318,
    sha256: '2fc39d31359a4b0a64f55876d8ff7fa8d780956ae2cb13463b0223e15148976b',
  },
} satisfies Record<string, WanWeight>;

export function weightsFor(mode: WanMode): WanWeight[] {
  const { clip, portrait, text, vae21, vae22, speech } = wanWeights;
  return mode === 'portrait' ? [portrait, text, vae21, speech] : [clip, text, vae22];
}
