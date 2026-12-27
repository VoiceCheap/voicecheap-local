# Generate short videos locally with Wan 2.2

Open **Tools → AI video** in the desktop app. This tool is independent of the dubbing workflow. It runs a fixed set of built-in nodes in a separate, local [ComfyUI installation](https://docs.comfy.org/installation/system_requirements). It does not use VoiceCheap minutes or require a hosted account.

| Mode | Input | Local model download from scratch | MP4 |
|---|---|---:|---|
| Text or image · TI2V 5B | A prompt, a starting image, or both | 18.1 GB | Silent, 24 fps |
| Max · T2V A14B | A prompt without a starting image | 35.6 GB | Silent, 16 fps |
| Max · I2V A14B | A starting image, with optional direction | 35.6 GB | Silent, 16 fps |
| Talking portrait · S2V 14B | An authorized portrait and voice recording, with optional direction | 24.0 GB | Audio, 16 fps |

### Choosing Max

Fast and Quality use the same 5B model. For a more powerful computer, choose **Max** under **Text or image**. Add the starting image before downloading if you want image animation. Studio selects the corresponding [Wan A14B pair](https://comfyanonymous.github.io/ComfyUI_examples/wan22/). Changing the input type changes the files required and dismisses any open confirmation. Only the selected files are offered. The portrait tool uses a separate audio-driven model.

Max starts at one second and renders at 1280 × 720, 720 × 1280 or 960 × 960. The two FP8 experts run in sequence. Expect higher memory use and longer processing. Free disk space alone does not establish GPU compatibility. The workflow has been validated against ComfyUI's node definitions. Full A14B inference has not been benchmarked in Studio.

## First run

1. Use a current ComfyUI installation on the same computer. Start it on the default loopback port (8188 or 8000). No custom nodes or cloud integration are required. Only run a local installation you trust. Check the port shown by Studio. Generation rechecks that port and never switches to another port by itself. If you change installations, click Refresh before generating.
2. Choose a mode. The studio checks which model names ComfyUI already lists. If weights are missing, review the file list and [model terms](https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged). Confirm and select ComfyUI's existing `models` directory. Only the listed weights are downloaded, and new files are checked against the pinned sizes and SHA-256 digests. A conflicting file is left in place. If you have the files already, use the paths below and refresh.
3. Start with **Fast** and one second. A GPU is strongly recommended. ComfyUI can move work between GPU and system memory. Available memory, operating system, competing workloads and duration affect performance. Memory warnings are guidance, not a guarantee that a job will finish.
4. Supply a short description (up to 1,000 characters) or an image. Supported images are JPEG, PNG and WebP up to 12 MiB. For a talking portrait, add a WAV or MP3 up to 24 MiB. Use only a portrait and voice you have permission to animate. The recording is clipped from the start. Use a recording at least as long as your selected duration.
5. Choose 1, 2 or 4 seconds. Fast uses 640 × 352 or 480 × 480 for 5B clips and 448 × 256 or 384 × 384 for talking portraits. Quality uses 832 × 480 or 640 × 640. Vertical framing reverses width and height. Click **Generate video**. Review the result and select **Save MP4** to save a copy.

ComfyUI keeps inputs and outputs locally in its `input/VoiceCheapStudio` and `output/VoiceCheapStudio` directories. Manage those copies in ComfyUI. Depending on its configuration, ComfyUI may include workflow metadata in the MP4. Review it before sharing. Closing the studio does not stop ComfyUI. If you close the app during rendering, check the output folder. Studio only offers targeted cancellation on compatible versions and never interrupts the whole queue.

## Files

All modes share the text encoder. Both Max variants also share the portrait decoder. The 5B and portrait models together use approximately 35.4 GB. Each Max pair adds 28.6 GB to that installation. All four sets use approximately 92.6 GB in decimal units. Allow at least 2 GiB of extra space on the model disk, plus room for ComfyUI, its runtime and your media. Install into existing subdirectories, without redirects through symbolic links.

| Subdirectory of models | File | Mode |
|---|---|---|
| text_encoders | umt5_xxl_fp8_e4m3fn_scaled.safetensors | All |
| diffusion_models | wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors | Max, text |
| diffusion_models | wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors | Max, text |
| diffusion_models | wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors | Max, image |
| diffusion_models | wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors | Max, image |
| diffusion_models | wan2.2_ti2v_5B_fp16.safetensors | Text or image |
| vae | wan2.2_vae.safetensors | Text or image |
| diffusion_models | wan2.2_s2v_14B_fp8_scaled.safetensors | Talking portrait |
| vae | wan_2.1_vae.safetensors | Both Max variants and talking portrait |
| audio_encoders | wav2vec2_large_english_fp16.safetensors | Talking portrait |

## Troubleshooting

- Choose a writable local drive with hard links (APFS, NTFS or ext4). FAT and exFAT do not support the installer's atomic file placement. Run ComfyUI under the same OS account as the studio. Installed weights are private to that account.
- If an abnormal shutdown left a hidden `.voicecheap-` partial file, retry the same download in the same folder. Studio only reclaims its own abandoned transfers. After a computer name change or a reused process ID, an old partial may stay on disk. Check for active downloads before removing any abandoned partial manually.
- If the service is offline, start ComfyUI and click Refresh. If built-in nodes are missing, update ComfyUI, restart it and try again. Model files must be discoverable under the exact names above.
- If a model is missing after installation, confirm which local service owns the selected directory. Restart it and refresh. Do not overwrite or rename an unrelated weight file.
- If generation runs out of memory, close other GPU workloads, try the 5B model with Fast and one second, or use a larger machine. The 14B model is substantially more demanding.
- The [model catalog](../../electron/src/main/wan/catalog.ts) identifies the pinned revision of the upstream weights. Weights are not included in the installers. See the [ComfyUI Wan guide](https://docs.comfy.org/tutorials/video/wan/wan2_2) and the [Wan model documentation](https://github.com/Wan-Video/Wan2.2).
