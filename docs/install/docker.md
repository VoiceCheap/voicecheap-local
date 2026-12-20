# VoiceCheap Local · Docker

Use the CPU profile from a reviewed source checkout on x86-64 Linux. The build downloads runtime dependencies and may require several GB. The native desktop app and the container use the same local port. Run one at a time.

Set a long random `OMNIVOICE_API_KEY` in the environment. Keep it private and out of shell history. Then run from the project root.

```sh
docker compose -f deploy/docker-compose.yml --profile cpu up --build
```

Open `http://127.0.0.1:49370` and provide the key when requested. The dedicated volume `voicecheap-local-data` mounts at `/app/voicecheap-local`. Back it up before changing versions.

| Setting | Container path |
| --- | --- |
| `VOICECHEAP_LOCAL_DATA_DIR` | `/app/voicecheap-local/data` |
| `VOICECHEAP_LOCAL_CACHE_DIR` | `/app/voicecheap-local/models` |
| `VOICECHEAP_LOCAL_ENV_FILE` | `/app/voicecheap-local/config/env` |

Use `docker compose -f deploy/docker-compose.yml --profile cpu down` to stop without dropping the volume. The browser build omits native desktop-only controls.

The default Docker mapping publishes MCP audio links for `http://127.0.0.1:49370`. For remote clients set `VOICECHEAP_LOCAL_MCP_AUDIO_ORIGIN` to the trusted HTTPS origin they use, without a path or credentials. A blank value returns relative links. The audio origin does not redirect API calls. When `VOICECHEAP_LOCAL_MCP_BASE_PATH` is set, remote clients receive paths relative to this mounted folder.
