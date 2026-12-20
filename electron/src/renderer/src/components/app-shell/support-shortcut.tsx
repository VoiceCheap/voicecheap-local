import { Link } from '@tanstack/react-router';
import { CloudIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { GithubStar } from './github-star';
import './support-shortcut.css';

export function SupportShortcut({ labelClassName }: { labelClassName?: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Link
        to="/pro"
        aria-label={t('proPage.title')}
        title={t('proPage.title')}
        className="app-no-drag inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <CloudIcon className="size-4" aria-hidden="true" />
        <span className={cn('hidden sm:inline', labelClassName)}>Cloud</span>
      </Link>
      <GithubStar />
    </div>
  );
}
