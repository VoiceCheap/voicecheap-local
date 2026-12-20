# Contributing to VoiceCheap Local

Use one branch per change. Keep patches independent of the hosted VoiceCheap application. Never commit credentials, private prompts, model weights, user recordings, traces or exported projects. Reproduce issues with synthetic content.

- Follow the root README to prepare a checkout. Run `bun run check:electron` for desktop changes, and `python3 -m unittest discover -s cli/tests` for agent delivery.
- With the backend environment installed, use `uv run --frozen pytest -q tests/test_local_translation.py` for the local translation connector.
- For a model change, include its exact revision, license, output terms, hardware support and installation size. Keep user acceptance and disclosure of optional online connections intact.
- Contributions to the fork must be compatible with AGPL-3.0-only. Preserve original notices. No upstream corporate contributor agreement applies to a contribution to this repository.

Report a security issue privately to the maintainers. Avoid posting recordings, keys or diagnostic logs in public issues.
