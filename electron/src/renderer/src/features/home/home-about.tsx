import { Link } from '@tanstack/react-router';
import { CloudIcon, ChevronRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function HomeAbout() {
  const { i18n } = useTranslation();
  const fr = i18n.language.startsWith('fr');
  return (
    <footer className="vc-footer">
      <Link to="/pro">
        <CloudIcon size={17} />
        {fr ? 'Voix premium et Lip Sync Pro sur le web' : 'Premium voices and Lip Sync Pro on the web'}
        <ChevronRightIcon size={14} />
      </Link>
      <Link to="/settings/about">AGPL-3.0 · {fr ? 'Crédits' : 'Credits'}</Link>
    </footer>
  );
}
