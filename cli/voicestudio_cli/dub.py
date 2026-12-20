"""One local video through the existing dub API. No installs or provider fallback."""
import math
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

from .config import loopback
from .errors import CLIError
from .transport import download

# A loopback HTTP server can itself be configured for remote transcription.
LOCAL_ASR = frozenset({
    'whisperx', 'faster-whisper', 'faster-whisper-isolated', 'mlx-whisper',
    'pytorch-whisper', 'nemo-parakeet', 'parakeet-mlx', 'moonshine', 'funasr', 'sherpa-onnx-asr',
})


def require_local(url):
    if not loopback(urlsplit(url).hostname):
        raise CLIError('local_required', 'Media delivery requires a loopback backend. Check voicecheap connection show.')


def language(value):
    if not re.fullmatch(r'[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?', value) or value.lower() == 'und':
        raise CLIError('usage_error', 'Specify a supported language code, e.g. fr, es or de.', exit_code=2)
    base, dash, region = value.partition('-')
    return base.lower() + dash + (region.title() if len(region) == 4 else region.upper())


def add_arguments(parser):
    parser.add_argument('input', help='Path to a local video')
    parser.add_argument('--target', '--to', type=language, default='fr', help='Target language code (default fr)')
    parser.add_argument('--source', type=language, help='Override source language detection')
    parser.add_argument('--voice', help='Use one saved voice (name or ID) for all lines')
    parser.add_argument('--provider', choices=('argos', 'nllb', 'ollama-local'), default='argos',
                        help='Installed offline translator (default argos)')
    parser.add_argument('--separate-background', action='store_true',
                        help='Use prepared separation weights to retain music and ambience when available')


def _preflight(client, provider):
    engines = client.json('GET', '/engines')
    asr = engines.get('asr', {}) if isinstance(engines, dict) else {}
    if not isinstance(asr, dict) or not isinstance(asr.get('active'), str) or asr['active'] not in LOCAL_ASR:
        raise CLIError('local_asr_required', 'Select a local transcription engine before dubbing.')
    for family in ('asr', 'tts'):
        group = engines.get(family)
        if not isinstance(group, dict) or not group.get('active'):
            raise CLIError('engine_required', f'Select a local {family} engine before dubbing.')
        active = next((row for row in (group.get('backends') or [])
                       if isinstance(row, dict) and row.get('id') == group['active']), {})
        if active.get('license_required') and not active.get('license_accepted'):
            raise CLIError('license_required', 'Review the active speech engine terms in Settings > Models.')
        if active.get('available') is False or (family == 'tts' and active.get('supports_cloning') is False):
            raise CLIError('engine_required', f'Check voicecheap engines list --type {family}. Dubbing needs cloning support.')
    translation = client.json('GET', '/engines/translation')
    rows = translation.get('engines', []) if isinstance(translation, dict) else []
    if not any(isinstance(row, dict) and row.get('id') == provider
               and row.get('ready', row.get('installed')) is True for row in rows or []):
        raise CLIError('translator_required', f'{provider} is not ready. Review voicecheap engines list --type translation '
                       'and the applicable model terms before installing anything.')


def _identifier(data, key):
    value = data.get(key) if isinstance(data, dict) else None
    if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_-]+', value):
        raise CLIError('invalid_response', f'Backend returned an invalid {key}.')
    return value


def _segments(transcript):
    rows = transcript.get('segments') if isinstance(transcript, dict) else None
    if not isinstance(rows, list) or not rows:
        raise CLIError('no_speech', 'The transcript contains no speech.')
    segments = {}
    for row in rows:
        if not isinstance(row, dict):
            raise CLIError('invalid_response', 'Malformed transcript segment.')
        key = row.get('id')
        text = row.get('text_original') or row.get('text')
        times = row.get('start'), row.get('end')
        if (type(key) not in (int, str) or not str(key).strip() or str(key) in segments
                or not isinstance(text, str) or not text.strip()
                or not all(type(t) in (float, int) and math.isfinite(t) for t in times)
                or not 0 <= times[0] < times[1]):
            raise CLIError('invalid_response', 'Expected unique, timed transcript segments with text.')
        segment = {'start': times[0], 'end': times[1], 'text': text}
        # Only honor job-scoped source assignments. A transcript must never
        # select a saved voice profile if the caller didn't choose it.
        profile = row.get('profile_id')
        if isinstance(profile, str) and profile.startswith(('auto:', 'auto-seg:')):
            segment['profile_id'] = profile
        segments[str(key)] = segment
    return segments


def _apply_translation(segments, result, target, voice):
    if not isinstance(result, dict) or result.get('target_lang', target) != target:
        raise CLIError('invalid_response', 'The translator did not return the requested language.')
    rows = result.get('translated')
    if not isinstance(rows, list):
        raise CLIError('invalid_response', 'Missing translated segments.')
    remaining = set(segments)
    for row in rows:
        key = str(row.get('id')) if isinstance(row, dict) else None
        if key not in remaining or row.get('error') or not isinstance(row.get('text'), str) or not row['text'].strip():
            raise CLIError('translation_failed', 'Invalid, failed or duplicate translation. No render started.')
        remaining.remove(key)
        segments[key].update(text=row['text'], target_lang=target,
                             profile_id=voice or segments[key].get('profile_id', ''))
    if remaining:
        raise CLIError('translation_failed', 'Missing translations. No render started.')


def _transcribe(client, job, voice, stream_events):
    # The legacy synchronous path deliberately discards all local references.
    # An explicit saved voice needs no sample extraction. For automatic casting
    # use the same timed source clips and final transcript as the desktop.
    if voice:
        return client.json('POST', f'/dub/transcribe/{job}')
    transcript = None
    last = None

    def capture(kind, event):
        nonlocal transcript, last
        if kind == 'final':
            transcript = event
        if kind == 'aborted':
            raise CLIError('cancelled', 'Transcription was cancelled.')
        last = kind

    with client.open('GET', f'/dub/transcribe-stream/{job}', query={'per_segment_refs': 'true'}) as response:
        stream_events(response, quiet=True, on_event=capture)
    if last != 'done' or not transcript:
        raise CLIError('incomplete_response', 'Missing the final timestamped transcript.')
    return transcript


def run(client, args, *, follow_task, resolve_voice, stream_events):
    require_local(client.url)
    video = Path(args.input).expanduser()
    if not video.is_file() or not video.stat().st_size:
        raise CLIError('file_error', 'Provide a non-empty local video file.')
    if not getattr(args, 'output', None):
        raise CLIError('usage_error', 'Use --output video.mp4 or --output - for raw video.', exit_code=2)
    if args.output != '-' and Path(args.output).expanduser().resolve() == video.resolve():
        raise CLIError('usage_error', 'Choose an output path different from the source.', exit_code=2)
    _preflight(client, args.provider)
    voice = resolve_voice(client, args.voice) if args.voice else ''
    stage, job = 'prepare', None

    def progress(label):
        nonlocal stage
        stage = label
        if not getattr(args, 'json', False):
            print(f'Dub: {label}…', file=sys.stderr, flush=True)

    try:
        progress('prepare')
        prepared = client.json('POST', '/dub/upload', files={'video': video},
                               form={'input_type': 'video', 'source_lang': args.source,
                                     'separate_background': args.separate_background})
        job = _identifier(prepared, 'job_id')
        ready = follow_task(client, _identifier(prepared, 'task_id'), args)
        if ready['type'] != 'ready' or ready.get('job_id', job) != job:
            raise CLIError('incomplete_response', 'Preparation did not confirm the uploaded video.')
        progress('transcribe')
        transcript = _transcribe(client, job, voice, stream_events)
        segments = _segments(transcript)
        source = args.source or transcript.get('source_lang')
        if not isinstance(source, str) or not source or source == 'und':
            raise CLIError('source_language_required', 'Source language unknown. Supply --source, e.g. --source en.')
        progress('translate')
        result = client.json('POST', '/dub/translate', payload={
            'job_id': job, 'provider': args.provider, 'quality': 'fast',
            'source_lang': source, 'target_lang': args.target,
            'segments': [{'id': key, **segment, 'target_lang': args.target} for key, segment in segments.items()],
        })
        _apply_translation(segments, result, args.target, voice)
        progress('generate')
        generated = client.json('POST', f'/dub/generate/{job}', payload={
            'segment_ids': list(segments), 'segments': list(segments.values()),
            'language': args.target, 'language_code': args.target, 'timing_strategy': 'strict_slot',
        })
        final = follow_task(client, _identifier(generated, 'task_id'), args)
        if (final['type'] != 'done' or final.get('language_code') != args.target
                or not isinstance(final.get('tracks'), list) or args.target not in final['tracks']
                or final.get('segments_processed') != len(segments)):
            raise CLIError('incomplete_response', 'Render did not confirm the complete target track.')
        progress('export')
        with client.open('GET', f'/dub/download/{job}', query=video_tracks(args.target)) as response:
            if response.status != 200 or response.headers.get('Content-Type', '').split(';')[0] != 'video/mp4':
                raise CLIError('invalid_response', 'Expected a complete MP4 video from the backend.')
            saved = download(response, args.output, overwrite=getattr(args, 'overwrite', False))
        args.output_written = True
        return {**saved, 'job_id': job, 'source_lang': source, 'target_lang': args.target,
                'segments': len(segments)}
    except CLIError as exc:
        context = f'Dub {stage}' + (f' (job {job})' if job else '')
        raise CLIError(exc.code, f'{context}: {exc}', status=exc.status, exit_code=exc.exit_code,
                       retry_after=exc.retry_after, details=exc.details) from exc


def video_tracks(language_code):
    return {'include_tracks': language_code, 'default_track': language_code}
