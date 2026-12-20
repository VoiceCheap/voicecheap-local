import { useTranslation } from 'react-i18next';
import { DubPopWordmark } from '@/components/dubpop-wordmark';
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
            <DubPopWordmark />
          </span>
        </SettingsRow>
        <SettingsRow id="about-version" title={t('about.version')}>
          <span className="font-mono text-xs">
            {bridge?.app.version ?? __APP_VERSION__} ({__BUILD_COMMIT__})
          </span>
        </SettingsRow>
      </SettingsSection>
      <p className="text-sm text-muted-foreground">
        VoiceCheap Local · AGPL-3.0-only<br />
        Based on VoiceStudio 0.6.1 © 2024–present Palash Debnath and VoiceStudio contributors.
      </p>
      <div className="flex flex-wrap gap-2">
        <ExternalLink href={REPO_URL}>GitHub · VoiceCheap Local</ExternalLink>
        <ExternalLink href={REPO_URL + '/blob/main/LICENSE-NOTICE.md'}>License &amp; credits</ExternalLink>
        <ExternalLink href="https://github.com/debpalash/VoiceStudio">VoiceStudio</ExternalLink>
      </div>
      <ModelCredits />
    </>
  );
}
