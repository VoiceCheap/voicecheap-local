import { useState } from 'react';
import { useStore } from '@tanstack/react-store';
import {
  FilePlayIcon,
  LanguagesIcon,
  SlidersHorizontalIcon,
  UploadIcon,
  XIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { LanguagePicker } from '@/features/clone/language-picker';
import { languageOptions } from '@/lib/language-options';
import { TRANSLATION_TARGET_LABELS } from '@/lib/translation-targets';
import { cn } from '@/lib/utils';
import {
  clearDubInputFiles,
  dubInputSelection,
  setDubInputSelection,
  useDubProjectOpening,
} from './dub-input-selection';
import { DUB_CARD } from './dub-section';
import { setDubTarget } from './dub-session';
import { formatFileSize } from './dub-source-row';
import type { DubPageModel } from './use-dub-page-model';

// Some desktop file managers supply no MIME type, especially for MKV.
const mediaExtensions = '.mp4,.mov,.mkv,.webm,.mp3,.wav,.flac,.m4a,.ogg,.aac,.opus,.avi,.m4v';
const mediaSuffixes = mediaExtensions.split(',');

function mediaSize(bytes: number, locale: string) {
  if (bytes >= 1_000_000) return formatFileSize(bytes, locale);
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: bytes < 1000 ? 'byte' : 'kilobyte',
    maximumFractionDigits: 1,
  }).format(bytes < 1000 ? bytes : bytes / 1000);
}

export function DubQuickSource({
  model,
  onStart,
  local = true,
  onAdvanced,
}: {
  model: DubPageModel;
  onStart: () => void;
  local?: boolean;
  onAdvanced: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { session, input, sourceGuide, busy, cancelling } = model;
  const { media, submitting } = useStore(dubInputSelection, (state) => state);
  const projectOpening = useDubProjectOpening();
  const locked = busy || cancelling || Boolean(session.recovery) || projectOpening || submitting;
  const [dragging, setDragging] = useState(false);
  const [issue, setIssue] = useState<'empty' | 'unsupported'>();
  const [target] = languageOptions([session.target], i18n.language, t('languagePicker.auto'));

  function choose(file?: File) {
    if (locked || !file) return;
    const name = file.name.toLowerCase();
    if (
      /\.(srt|vtt)$/.test(name) ||
      (!/^(audio|video)\//.test(file.type) && !mediaSuffixes.some((ext) => name.endsWith(ext)))
    ) {
      setIssue('unsupported');
      return;
    }
    if (!file.size) {
      setIssue('empty');
      return;
    }
    setIssue(undefined);
    // Drop any previous subtitle pairing without changing the saved background preference.
    clearDubInputFiles();
    setDubInputSelection({ media: file, step: 1, srtChoice: false });
  }

  return (
    <div
      ref={sourceGuide}
      data-slot="dub-quick-source"
      className={cn(DUB_CARD, 'mx-auto w-full max-w-xl space-y-3 rounded-2xl p-4')}
    >
      <input
        ref={input}
        type="file"
        accept={`audio/*,video/*,${mediaExtensions}`}
        className="hidden"
        disabled={locked}
        onChange={(event) => {
          choose(event.currentTarget.files?.[0]);
          event.currentTarget.value = '';
        }}
      />
      <div
        className={cn(
          'rounded-xl border transition-colors',
          media ? 'border-border bg-muted/30' : 'border-dashed border-primary/35 bg-primary/[0.04]',
          dragging && !locked && 'border-primary bg-primary/10',
        )}
        onDragOver={(event) => {
          event.preventDefault();
          if (!locked) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          choose(event.dataTransfer.files[0]);
        }}
      >
        {media ? (
          <div className="flex flex-wrap items-center gap-2 p-3">
            <div className="flex min-w-0 flex-[1_1_11rem] items-center gap-2" role="status">
              <FilePlayIcon aria-hidden="true" className="size-5 shrink-0 text-primary" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium" title={media.name}>
                  {media.name}
                </p>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {mediaSize(media.size, i18n.language)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                disabled={locked}
                onClick={() => input.current?.click()}
              >
                {t('dub.change_file')}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('common.cancel')}
                title={t('common.cancel')}
                disabled={locked}
                onClick={() => {
                  setIssue(undefined);
                  clearDubInputFiles();
                }}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            data-slot="dub-choose-source"
            className="flex w-full flex-col items-center gap-1.5 rounded-xl px-3 py-5 text-center text-sm font-medium transition-colors hover:bg-primary/5 focus-visible:outline-ring disabled:opacity-50"
            disabled={locked}
            onClick={() => input.current?.click()}
          >
            <UploadIcon aria-hidden="true" className="mb-1 size-5 text-primary" />
            <span className="text-balance">{t('dub.drop_here')}</span>
            <span className="text-xs font-normal text-muted-foreground">
              {t('dub.supported_formats')}
            </span>
            <span className="mt-1 text-primary">{t('dub.flow_file')}</span>
          </button>
        )}
      </div>
      {issue && (
        <p role="alert" className="text-xs text-warning">
          {t(issue === 'empty' ? 'dub.input_issue_empty' : 'dub.input_issue_unsupported')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{t('dub.target_language')}</span>
        <LanguagePicker
          ariaLabel={t('dub.target_language')}
          className="flex-1 border border-border bg-background [&>svg:last-child]:ms-auto"
          value={session.target}
          options={TRANSLATION_TARGET_LABELS}
          disabled={locked}
          onValueChange={(target) => setDubTarget(target)}
        />
      </div>
      <div className="space-y-1">
        <Button
          size="lg"
          className="h-auto min-h-10 w-full whitespace-normal py-2"
          disabled={locked || !media || !session.target}
          onClick={() => onStart()}
        >
          <LanguagesIcon aria-hidden="true" />
          {local
            ? t('dub.quick_translate_to', { language: target.label })
            : t('dub.prepare_project')}
        </Button>
        <Button
          variant="link"
          className="h-auto min-h-8 w-full whitespace-normal text-xs text-muted-foreground hover:text-foreground"
          disabled={locked}
          onClick={() => onAdvanced()}
        >
          <SlidersHorizontalIcon aria-hidden="true" className="size-3.5" />
          {t('dub.advanced')} · SRT · {t('dub.use_link')}
        </Button>
      </div>
    </div>
  );
}
