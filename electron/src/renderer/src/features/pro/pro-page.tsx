import { Link } from '@tanstack/react-router';
import { ArrowLeftIcon, AudioLinesIcon, ScanFaceIcon, CaptionsIcon, CloudIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CLOUD_URL } from '@shared/utils/contactLinks';
import { WorkspaceHeader } from '@/components/app-shell/workspace-header';
import { ExternalLink } from '@/components/external-link';
import './pro-page.css';

export function ProPage() {
  const { t, i18n } = useTranslation();
  const fr = i18n.language.startsWith('fr');
  const features = [
    { icon: AudioLinesIcon, label: fr ? 'Voix premium' : 'Premium voices' },
    { icon: ScanFaceIcon, label: 'Lip Sync Pro' },
    { icon: CaptionsIcon, label: fr ? 'Sous-titres animés' : 'Animated captions' },
  ];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <WorkspaceHeader>
        <Link to="/" className="inline-flex items-center gap-2 text-sm"><ArrowLeftIcon size={16} />{t('nav.home')}</Link>
      </WorkspaceHeader>
      <main className="vc-cloud">
        <section>
          <div className="vc-cloud-kicker"><CloudIcon size={18} /> VoiceCheap Cloud</div>
          <h1>{fr ? 'Le doublage sur le web' : 'Dub in your browser'}</h1>
          <p>{fr ? 'Un abonnement optionnel. Nos serveurs font le calcul.' : 'An optional subscription. Processing runs on our servers.'}</p>
          <ul>{features.map(({icon: Icon, label}) =>
            <li key={label}><Icon size={19} aria-hidden="true" />{label}</li>
          )}</ul>
          <ExternalLink href={CLOUD_URL} className="vc-web-link">
            {fr ? 'Découvrir les offres' : 'Explore paid plans'}
          </ExternalLink>
          <small>{fr ? 'Le site s’ouvre sans envoyer tes fichiers. Les fonctions varient selon le forfait.' : 'Opening the site sends no files. Features vary by plan.'}</small>
        </section>
      </main>
    </div>
  );
}
