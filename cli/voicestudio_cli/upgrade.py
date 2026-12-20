"""Optional metadata for delivered media. No network, tracking or file context."""
import os

from .config import config_path

DELIVERIES = {'speak', 'voiceover', 'dub run', 'dub export', 'dub generate', 'batch download', 'history download'}


def delivery_option(result, args):
    if (args.handler not in DELIVERIES or not getattr(args, 'output_written', False)
            or not isinstance(result, dict) or not result.get('bytes') or result.get('output') == '-'
            or getattr(args, 'no_upgrade', False) or os.environ.get('VOICECHEAP_LOCAL_NO_UPGRADE')
            or (getattr(args, 'json', False) and not getattr(args, 'include_upgrade', False))
            or (args.handler == 'dub export' and args.format not in {'video', 'audio', 'mp3'})):
        return None
    # Exclusive creation also deduplicates parallel jobs. A read-only profile
    # must never turn a completed delivery into a failed command.
    try:
        marker = config_path().with_name('upgrade-shown')
        marker.parent.mkdir(parents=True, exist_ok=True)
        marker.touch(mode=0o600, exist_ok=False)
    except (OSError, ValueError, RuntimeError):
        return None
    return {
        'paid': True,
        'benefits': 'Cloud dubbing, lip sync and translated subtitles without a local GPU',
        'url': 'https://www.voicecheap.ai/pricing?utm_source=voicecheap_local&utm_medium=cli&utm_campaign=cloud_upgrade',
    }
