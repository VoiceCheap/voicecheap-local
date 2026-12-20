// Map explicit Local settings to the internal names used by Vite and Python.
// Inherited upstream routing and storage must not select a different installation.
export function devEnvironment(parent = process.env) {
  const env = { ...parent };
  for (const suffix of [
    "PORT", "BIND_HOST", "UI_PORT", "BACKEND_CMD", "DATA_DIR", "ENV_FILE",
    "CACHE_DIR", "ENGINES_DIR", "FRONTEND_DIST", "GGUF_BIN_DIR", "DIAGNOSTICS_DIR",
  ]) {
    const key = "OMNIVOICE_" + suffix;
    delete env[key];
    const selected = env["VOICECHEAP_LOCAL_" + suffix]?.trim();
    if (selected) env[key] = selected;
  }
  for (const suffix of ["SKIP_BACKEND", "ELECTRON_PROXY_PORT", "ALLOW_MULTIPLE_INSTANCES"]) {
    const key = "VOICESTUDIO_" + suffix;
    delete env[key];
    const selected = env["VOICECHEAP_LOCAL_" + suffix]?.trim();
    if (selected) env[key] = selected;
  }
  for (const key of [
    "OMNIVOICE_API_URL", "OMNIVOICE_URL", "OMNIVOICE_HOST", "OMNIVOICE_API_KEY",
    "VOICESTUDIO_UI_PORT", "VOICESTUDIO_USER_DATA", "VOICESTUDIO_DISTRIBUTION",
    "VOICESTUDIO_DESKTOP_APP", "ELECTRON_RENDERER_URL", "ELECTRON_RUN_AS_NODE",
    "HF_HOME", "HF_HUB_CACHE", "HUGGINGFACE_HUB_CACHE", "TORCH_HOME",
    "UV_PROJECT_ENVIRONMENT", "VIRTUAL_ENV", "PYTHONHOME", "PYTHONPATH",
  ]) delete env[key];
  return env;
}
