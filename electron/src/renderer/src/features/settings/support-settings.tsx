import { useTranslation } from 'react-i18next';
import { ISSUES_URL, REPO_URL } from '@shared/utils/contactLinks';
import { ExternalLink } from '@/components/external-link';
import { SettingsSection } from './settings-layout';

export function SupportSettings() {
  const { i18n } = useTranslation();
  const fr = i18n.language.startsWith('fr');
  return (
    <SettingsSection title="VoiceCheap Local">
      <div className="flex flex-wrap gap-2 py-4">
        <ExternalLink href={ISSUES_URL}>{fr ? 'Signaler un problème' : 'Report an issue'}</ExternalLink>
        <ExternalLink href={REPO_URL}>{fr ? 'Code source' : 'Source code'}</ExternalLink>
        <ExternalLink href={REPO_URL + '/blob/main/LICENSE'}>AGPL-3.0</ExternalLink>
      </div>
    </SettingsSection>
  );
}
