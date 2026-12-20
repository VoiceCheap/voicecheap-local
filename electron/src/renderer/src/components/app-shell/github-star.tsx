import { StarIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { REPO_URL } from '@shared/utils/contactLinks';
import { ExternalLink } from '@/components/external-link';

// Don't phone home on launch. Visits to GitHub are always user-initiated.
export function GithubStar() {
  const { t } = useTranslation();
  return (
    <ExternalLink
      href={REPO_URL}
      title={t('support.star_github')}
      variant="ghost"
      showIcon={false}
      className="app-no-drag gap-1.5 px-2 text-xs text-muted-foreground"
    >
      <StarIcon aria-hidden="true" />
      <span className="sr-only lg:not-sr-only">GitHub</span>
    </ExternalLink>
  );
}
