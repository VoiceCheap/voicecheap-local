import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ClapperboardIcon,
  DownloadIcon,
  FileAudioIcon,
  ImagePlusIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
  XIcon,
} from 'lucide-react';
import { getBridge } from '@/components/bridge';
import { ExternalLink } from '@/components/external-link';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { createObjectUrl, revokeObjectUrl } from '@/lib/audio/object-url';
import { saveNativeData } from '@/lib/native-save';
import { cn } from '@/lib/utils';
import {
  WAN_COMFY_GUIDE,
  WAN_MAX_AUDIO,
  WAN_MAX_IMAGE,
  WAN_MODEL_ORIGIN,
  wanLabels,
  isWanMax,
  wanDimensions,
  type WanDownload,
  type WanError,
  type WanJob,
  type WanMode,
  type WanRatio,
  type WanStatus,
} from '@shared/wan';

const idle: WanDownload = { state: 'idle', received: 0, total: 0 };
const profiles = ['fast', 'quality', 'max'] as const;
const ratioOptions = { landscape: '≈ 16:9', square: '1:1', portrait: '≈ 9:16' } as const;

function MediaField({
  audio = false,
  file,
  onChange,
  disabled,
  optional,
}: {
  audio?: boolean;
  file?: File;
  onChange: (file: File | undefined) => void;
  disabled: boolean;
  optional?: boolean;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState(false);
  const types = audio
    ? ['audio/mpeg', 'audio/wav', 'audio/x-wav']
    : ['image/jpeg', 'image/png', 'image/webp'];
  const limit = audio ? WAN_MAX_AUDIO : WAN_MAX_IMAGE;
  const Icon = audio ? FileAudioIcon : ImagePlusIcon;
  const label = t(audio ? 'wanVideo.audio' : 'wanVideo.image');
  return (
    <div className="min-w-0 space-y-1">
      <input
        ref={input}
        hidden
        type="file"
        aria-label={label}
        accept={types.join(',')}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.files?.[0];
          event.target.value = '';
          if (!next) return;
          const valid = types.includes(next.type) && next.size > 0 && next.size <= limit;
          setInvalid(!valid);
          onChange(valid ? next : undefined);
        }}
      />
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-xl border border-dashed bg-muted/30 px-3 py-2 text-start hover:bg-muted/70 disabled:opacity-60"
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          <Icon className="size-5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 text-sm font-medium">
            <span className="block truncate">{file?.name || label}</span>
            <span className="block text-xs font-normal text-muted-foreground">
              {file
                ? t('dub.change_file')
                : (optional ? t('wanVideo.optional') + ' · ' : '') +
                  (audio ? 'MP3, WAV · 24 MB' : 'JPG, PNG, WebP · 12 MB')}
            </span>
          </span>
        </button>
        {file && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={t('common.remove', { term: file.name })}
            disabled={disabled}
            onClick={() => onChange(undefined)}
          >
            <XIcon />
          </Button>
        )}
      </div>
      {invalid && (
        <p role="alert" className="text-xs text-destructive">
          {t('wanVideo.invalid')}
        </p>
      )}
    </div>
  );
}

function usePreviewUrl(source?: File | Uint8Array) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const blob =
      source instanceof Uint8Array
        ? new Blob([new Uint8Array(source)], { type: 'video/mp4' })
        : source;
    const link = blob ? createObjectUrl(blob) : null;
    setUrl(link);
    return () => revokeObjectUrl(link);
  }, [source]);
  return url;
}

function DisplayError({ code }: { code: WanError }) {
  const { t } = useTranslation();
  return (
    <p role="alert" className="text-sm text-destructive">
      {t('wanVideo.' + code)}
    </p>
  );
}

export function WanVideo() {
  const { t, i18n } = useTranslation();
  const api = getBridge()?.wan;
  const [tab, setTab] = useState<'clip' | 'portrait'>('clip');
  const [prompt, setPrompt] = useState('');
  const [image, setImage] = useState<File>();
  const [audio, setAudio] = useState<File>();
  const [consent, setConsent] = useState(false);
  const [seconds, setSeconds] = useState<1 | 2 | 4>(1);
  const [ratio, setRatio] = useState<WanRatio>('landscape');
  const [profile, setProfile] = useState<(typeof profiles)[number]>('fast');
  const quality = profile === 'quality';
  const [probe, setProbe] = useState(0);
  const [inspection, setInspection] = useState<{ mode: WanMode; status: WanStatus }>();
  const [download, setDownload] = useState<WanDownload>(idle);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<WanError>();
  const [action, setAction] = useState(false);
  const [saving, setSaving] = useState(false);
  const [recovering, setRecovering] = useState(true);
  const [job, setJob] = useState<WanJob | null>(null);
  const [phase, setPhase] = useState<'queued' | 'running' | 'done'>('queued');
  const [bytes, setBytes] = useState<Uint8Array>();
  const [retry, setRetry] = useState(false);
  const imageUrl = usePreviewUrl(image);
  const url = usePreviewUrl(bytes);
  const lock = useRef(false);
  const portrait = tab === 'portrait';
  const maxMode = image ? 'max-image' : 'max-text';
  const max = profile === 'max';
  const mode: WanMode = job?.mode ?? (max ? maxMode : tab);
  const status = inspection?.mode === mode ? inspection.status : undefined;
  const installing = download.state === 'downloading' || download.state === 'choosing';
  const busy = recovering || installing || action || !!job || saving;
  const ready = status?.engine === 'ready' && !!status.port && !status.missing.length;
  const downloadForMode = !download.mode || download.mode === mode;
  useEffect(() => {
    // Both the download restore and the inspection can finish first.
    if (ready && downloadForMode && download.state === 'error') setDownload(idle);
  }, [ready, downloadForMode, download.state]);
  const visibleError =
    error ??
    (downloadForMode && download.state === 'error' && status?.engine === 'ready' && !ready
      ? (download.error ?? 'downloadFailed')
      : undefined);
  const canSubmit =
    ready && !busy && (portrait ? !!image && !!audio && consent : !!prompt.trim() || !!image);
  const warnAboutMemory =
    portrait ||
    max ||
    (status &&
      (status.device === 'cpu' ||
        (status.device === 'mps' ? status.ramGB < 24 : (status.gpuGB ?? 0) < 8)));
  const size = (n: number) =>
    new Intl.NumberFormat(i18n.language, {
      style: 'unit',
      unit: 'gigabyte',
      maximumFractionDigits: 1,
    }).format(n / 1e9);
  const refresh = () => {
    setInspection(undefined);
    setConsent(false);
    setError(undefined);
    setConfirm(false);
    setProbe((i) => i + 1);
  };

  useEffect(() => {
    if (!api) return;
    let live = true;
    api
      .inspect(mode)
      .then((r) => {
        if (!live) return;
        if (r.ok) setInspection({ mode, status: r.value });
        else setError(r.error);
      })
      .catch(() => {
        if (live) setError('offline');
      });
    return () => {
      live = false;
    };
  }, [api, mode, probe]);

  useEffect(() => {
    if (!api) return;
    let live = true;
    api
      .current()
      .then((active) => {
        if (live && active) {
          setRatio(active.settings.ratio);
          setSeconds(active.settings.seconds);
          setProfile(isWanMax(active.mode) ? 'max' : active.settings.quality ? 'quality' : 'fast');
          setTab(active.mode === 'portrait' ? 'portrait' : 'clip');
          setJob(active);
        }
      })
      .catch(() => {
        if (live) setError('offline');
      })
      .finally(() => {
        if (live) setRecovering(false);
      });
    api
      .download()
      .then((state) => {
        if (!live || state.state === 'idle') return;
        setDownload(state);
      })
      .catch(() => {
        if (live) setError('downloadFailed');
      });
    return () => {
      live = false;
    };
  }, [api]);

  useEffect(() => {
    if (!api || !installing) return;
    let live = true;
    let timer: number;
    const poll = async () => {
      try {
        const state = await api.download();
        if (!live) return;
        setDownload(state);
        if (state.state === 'downloading' || state.state === 'choosing')
          timer = window.setTimeout(poll, 700);
        else if (state.state === 'done') {
          setProbe((i) => i + 1);
        }
      } catch {
        if (live) {
          setError('downloadFailed');
          setDownload(idle);
        }
      }
    };
    void poll();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [api, installing]);

  useEffect(() => {
    if (!job || !api || retry) return;
    let live = true;
    let timer: number;
    const poll = async () => {
      try {
        const result = await api.poll(job.id);
        if (!live) return;
        if (!result.ok) {
          setError(result.error);
          if (result.error === 'offline') setRetry(true);
          else setJob(null);
          return;
        }
        if (result.value === 'done') {
          setPhase('done');
          const file = await api.video(job.id);
          if (!live) return;
          if (file.ok) {
            setBytes(file.value);
            setJob(null);
            setError(undefined);
          } else {
            setError(file.error);
            setRetry(true);
          }
          return;
        }
        setPhase(result.value);
        timer = window.setTimeout(poll, 2000);
      } catch {
        if (live) {
          setError('offline');
          setRetry(true);
        }
      }
    };
    void poll();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [api, job, retry]);

  async function run(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setAction(true);
    setError(undefined);
    try {
      await task();
    } catch {
      setError('failed');
    } finally {
      lock.current = false;
      setAction(false);
    }
  }
  async function start() {
    const port = status?.port;
    if (!api || !canSubmit || !port) return;
    await run(async () => {
      const media = async (file: File) => ({
        mime: file.type,
        data: new Uint8Array(await file.arrayBuffer()),
      });
      const result = await api.start(
        {
          mode,
          prompt,
          seconds,
          ratio,
          quality,
          ...(image ? { image: await media(image) } : {}),
          ...(portrait && audio ? { audio: await media(audio), consent } : {}),
        },
        port,
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setPhase('queued');
      setRetry(false);
      setBytes(undefined);
      setJob({
        id: result.value,
        mode,
        cancellable: !!status?.cancellable,
        settings: { ratio, seconds, quality },
      });
    });
  }
  async function install() {
    if (!api || !status?.missing.length || busy) return;
    await run(async () => {
      setConfirm(false);
      const result = await api.install(mode, status.missing);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setDownload(result.value);
    });
  }
  async function save() {
    if (!job && bytes && !saving) {
      setSaving(true);
      try {
        await saveNativeData({
          data: bytes,
          suggestedName: 'VoiceCheapStudio-Wan-' + Date.now() + '.mp4',
        });
      } catch {
        setError('failed');
      } finally {
        setSaving(false);
      }
    }
  }
  if (!api) return <p>{t('wanVideo.noEngine')}</p>;
  return (
    <div className="mx-auto max-w-4xl space-y-6" data-slot="wan-video">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold tracking-tight">{t('wanVideo.title')}</h2>
        <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
          <span>Wan 2.2 · {wanLabels[mode]}</span>
          {ready && (
            <CheckCircle2Icon
              aria-label={t('wanVideo.ready')}
              className="size-4 text-emerald-500"
            />
          )}
        </div>
      </header>
      <div className="grid gap-6 @3xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <div
            className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1"
            role="group"
            aria-label={t('wanVideo.title')}
          >
            {(['clip', 'portrait'] as const).map((m) => (
              <Button
                key={m}
                className="h-auto min-h-9 whitespace-normal"
                disabled={busy}
                aria-pressed={tab === m}
                variant={tab === m ? 'outline' : 'ghost'}
                onClick={() => {
                  if (tab === m) return;
                  setTab(m);
                  setRatio(m === 'clip' ? 'landscape' : 'square');
                  setSeconds(1);
                  setConsent(false);
                  setImage(undefined);
                  setAudio(undefined);
                  setProfile('fast');
                  setBytes(undefined);
                  setPrompt('');
                  refresh();
                }}
              >
                {t(m === 'clip' ? 'wanVideo.clip' : 'wanVideo.portrait')}
              </Button>
            ))}
          </div>
          <label className="block space-y-2 text-sm font-medium">
            <span>
              {t('wanVideo.prompt')}
              {portrait || image ? ' · ' + t('wanVideo.optional') : ''}
            </span>
            <Textarea
              className="min-h-24 p-3"
              maxLength={1000}
              value={prompt}
              disabled={busy}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={portrait ? undefined : t('wanVideo.placeholder')}
            />
          </label>
          <MediaField
            key={tab}
            file={image}
            onChange={(f) => {
              if (max && !!f !== !!image) refresh();
              setImage(f);
              setConsent(false);
            }}
            disabled={busy}
            optional={!portrait}
          />
          {portrait && (
            <>
              <MediaField
                file={audio}
                onChange={(f) => {
                  setAudio(f);
                  setConsent(false);
                }}
                audio
                disabled={busy}
              />
              <p className="text-xs text-muted-foreground">
                {t('wanVideo.audioNote', { seconds })}
              </p>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-primary"
                  checked={consent}
                  disabled={busy}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                {t('wanVideo.rights')}
              </label>
            </>
          )}
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1.5 text-sm">
              {t('wanVideo.format')}
              <select
                className="h-10 rounded-lg border bg-card px-3"
                value={ratio}
                disabled={busy}
                onChange={(e) => setRatio(e.target.value as WanRatio)}
              >
                {Object.entries(ratioOptions).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1.5 text-sm">
              {t('wanVideo.duration')}
              <select
                className="h-10 rounded-lg border bg-card px-3"
                value={seconds}
                disabled={busy}
                onChange={(e) => setSeconds(Number(e.target.value) as 1 | 2 | 4)}
              >
                {[1, 2, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} s
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className={cn('grid gap-2', portrait ? 'grid-cols-2' : 'grid-cols-3')}>
            {profiles.map((option) =>
              portrait && option === 'max' ? null : (
                <Button
                  variant={profile === option ? 'secondary' : 'outline'}
                  className="h-auto min-h-14 min-w-0 flex-col gap-0.5 whitespace-normal px-1.5 py-2 text-center aria-pressed:ring-1 aria-pressed:ring-primary"
                  key={option}
                  disabled={busy}
                  aria-pressed={profile === option}
                  onClick={() => {
                    if (option === profile) return;
                    if (max || option === 'max') refresh();
                    if (option === 'max') setSeconds(1);
                    setProfile(option);
                  }}
                >
                  <span className="max-w-full break-words">
                    {t(
                      option === 'max'
                        ? 'performanceProfile.max'
                        : option === 'quality'
                          ? 'performanceProfile.quality'
                          : 'performanceProfile.fast',
                    )}
                  </span>
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {wanDimensions({
                      mode: option === 'max' ? maxMode : tab,
                      ratio,
                      quality: option === 'quality',
                    }).join('×')}
                  </span>
                </Button>
              ),
            )}
          </div>
          {max && (
            <p className="text-pretty text-xs leading-relaxed text-muted-foreground">
              {t('wanVideo.maxHelp')}
            </p>
          )}
        </div>
        <div className="min-w-0 space-y-3">
          <div className="relative grid aspect-video min-h-44 place-items-center overflow-hidden rounded-2xl border bg-muted/35">
            {url ? (
              <video
                key={url}
                controls
                playsInline
                src={url}
                className="size-full max-h-80 object-contain"
              />
            ) : imageUrl && !job ? (
              <img
                src={imageUrl}
                alt={t('wanVideo.image')}
                className="absolute inset-0 size-full object-contain"
              />
            ) : (
              <div
                role="status"
                className="grid justify-items-center gap-3 text-center text-sm text-muted-foreground"
              >
                {job && !retry ? (
                  <>
                    <LoaderCircleIcon className="size-7 animate-spin" />
                    {t(phase === 'queued' ? 'wanVideo.queued' : 'wanVideo.running')}
                  </>
                ) : (
                  <ClapperboardIcon aria-hidden="true" className="size-9 opacity-50" />
                )}
              </div>
            )}
          </div>
          {url && (
            <Button
              variant="outline"
              className="w-full"
              disabled={saving}
              onClick={() => void save()}
            >
              <DownloadIcon />
              {t(saving ? 'common.saving' : 'wanVideo.save')}
            </Button>
          )}
          {job ? (
            <>
              {retry && (
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    setError(undefined);
                    setRetry(false);
                  }}
                >
                  {t('common.retry')}
                </Button>
              )}
              {retry && phase === 'done' && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    void run(async () => {
                      await api.forget(job.id);
                      setJob(null);
                      setRetry(false);
                      refresh();
                    })
                  }
                >
                  {t('common.close')}
                </Button>
              )}
              {job.cancellable && phase !== 'done' && (
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={action}
                  onClick={() =>
                    void run(async () => {
                      const r = await api.cancel(job.id);
                      if (!r.ok) {
                        setError(r.error);
                        if (r.error === 'unknownJob') setJob(null);
                      } else if (r.value) {
                        setJob(null);
                        setRetry(false);
                      } else setRetry(false);
                    })
                  }
                >
                  {t('common.cancel')}
                </Button>
              )}
            </>
          ) : null}
          {visibleError && <DisplayError code={visibleError} />}
          <div className="space-y-2 rounded-xl border bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm font-medium">
                {ready && <CheckCircle2Icon className="size-4 text-emerald-500" />}
                {ready ? t('wanVideo.ready') : 'ComfyUI'}
              </p>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('common.refresh')}
                disabled={busy}
                onClick={refresh}
              >
                <RefreshCwIcon className={cn('size-4', !status && !error && 'animate-spin')} />
              </Button>
            </div>
            {status && status.engine !== 'ready' && (
              <>
                <p className="text-xs text-muted-foreground">
                  {t(status.engine === 'offline' ? 'wanVideo.offline' : 'wanVideo.incompatible')}
                </p>
                <ExternalLink href={WAN_COMFY_GUIDE}>{t('wanVideo.guide')}</ExternalLink>
                <span className="text-xs text-muted-foreground">
                  {' '}
                  · Wan 2.2 ≈ {size(status.downloadBytes)}
                </span>
              </>
            )}
            {status?.engine === 'ready' && (
              <>
                <p className="text-xs text-muted-foreground">
                  {status.device?.toUpperCase()} · {status.ramGB} GB RAM
                  {status.gpuGB ? ' · ' + status.gpuGB + ' GB VRAM' : ''}
                  {status.port && ' · ComfyUI · ' + status.port}
                </p>
              </>
            )}
            {warnAboutMemory && (
              <p className="flex items-start gap-2 rounded-lg bg-amber-500/10 p-2 text-xs font-medium text-amber-800 dark:text-amber-300">
                <AlertCircleIcon className="size-4 shrink-0" />
                {t('wanVideo.warning')}
              </p>
            )}
            {installing ? (
              <div className="space-y-2">
                <progress className="w-full" max={download.total || 1} value={download.received} />
                <div className="flex flex-wrap items-center justify-between text-xs">
                  {size(download.received)} / {size(download.total)}
                  <Button variant="outline" size="sm" onClick={() => void api.cancelDownload()}>
                    {t('common.cancel')}
                  </Button>
                </div>
              </div>
            ) : (
              status?.engine === 'ready' &&
              status.missing.length > 0 && (
                <>
                  {downloadForMode && download.state === 'done' && (
                    <p className="text-xs">{t('wanVideo.refreshModels')}</p>
                  )}
                  {confirm ? (
                    <div className="space-y-2 text-xs">
                      <strong>{t('wanVideo.confirm')}</strong>
                      <ul className="list-inside list-disc break-all text-muted-foreground">
                        {status.missing.map((file) => (
                          <li key={file}>{file}</li>
                        ))}
                      </ul>
                      <ExternalLink variant="link" href={WAN_MODEL_ORIGIN}>
                        Apache 2.0
                      </ExternalLink>
                      <p>{t('wanVideo.choose')}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="outline" onClick={() => setConfirm(false)}>
                          {t('common.cancel')}
                        </Button>
                        <Button disabled={busy} onClick={() => void install()}>
                          {t('common.confirm')} · {size(status.downloadBytes)}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      className="h-auto min-h-10 w-full whitespace-normal"
                      disabled={busy}
                      onClick={() => setConfirm(true)}
                    >
                      <DownloadIcon />
                      {t('wanVideo.download', { size: size(status.downloadBytes) })}
                    </Button>
                  )}
                </>
              )
            )}
          </div>
          {!job && (
            <Button size="lg" className="w-full" disabled={!canSubmit} onClick={() => void start()}>
              {action ? <LoaderCircleIcon className="animate-spin" /> : <ClapperboardIcon />}
              {t('wanVideo.generate')}
            </Button>
          )}
          <p className="text-center text-xs text-muted-foreground">{t('wanVideo.local')}</p>
        </div>
      </div>
    </div>
  );
}
