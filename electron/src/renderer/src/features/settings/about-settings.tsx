import { useTranslation } from 'react-i18next';
import { AppWordmark } from '@/components/app-wordmark';
import { getBridge } from '@/components/bridge';
import { ExternalLink } from '@/components/external-link';
import { REPO_URL } from '@shared/utils/contactLinks';
import { brandIcon } from '@/lib/brand';
import { ModelCredits } from './model-credits';
import { SettingsRow, SettingsSection } from './settings-layout';

export function AboutSettings() {
  const { t } = useTranslation();
  const bridge = getBridge();
  return (
    <>
      <SettingsSection title={t('about.title')}>
        <SettingsRow id="about-app" title={t('about.app')}>
          <span className="inline-flex items-center gap-2 text-sm font-medium" translate="no">
            <img src={brandIcon} alt="" className="size-5" />
            <AppWordmark />
          </span>
        </SettingsRow>
        <SettingsRow id="about-version" title={t('about.version')}>
          <span className="font-mono text-xs">
            {bridge?.app.version ?? __APP_VERSION__} ({__BUILD_COMMIT__})
          </span>
        </SettingsRow>
      </SettingsSection>
      <div className="flex flex-wrap gap-2">
        <ExternalLink href={REPO_URL}>GitHub · VoiceCheapStudio</ExternalLink>
        <ExternalLink href={REPO_URL + '/blob/main/LICENSE-NOTICE.md'}>
          AGPL-3.0-only · License &amp; credits
        </ExternalLink>
      </div>
      <details className="text-sm text-muted-foreground">
        <summary className="cursor-pointer">Copyright · AGPL-3.0-only</summary>
        <p className="my-2">
          © 2024–present Palash Debnath and VoiceStudio contributors.
          Modified by VoiceCheap, December 2026. Distributed without warranty.
        </p>
        <ExternalLink href="https://github.com/debpalash/VoiceStudio">Original source</ExternalLink>
      </details>
      <ModelCredits />
    </>
  );
}
