import { toast } from 'sonner';

const OFFER_SEEN = 'voicecheap.local.export.cloud.v1';

/** Local state only. The comparison opens inside the editor, without a network request. */
export function offerAfterExport(language: string, compare: () => void) {
  try {
    if (localStorage.getItem(OFFER_SEEN)) return;
    localStorage.setItem(OFFER_SEEN, '1');
  } catch {
    // When storage is unavailable we can't guarantee a single offer.
    return;
  }
  const fr = language.startsWith('fr');
  toast.success(fr ? 'Doublage exporté' : 'Dub exported', {
    description: fr
      ? 'Lip Sync Pro est disponible avec un abonnement sur le web.'
      : 'Lip Sync Pro is available with a paid web plan.',
    duration: 8000,
    action: { label: fr ? 'Découvrir' : 'Explore', onClick: compare },
  });
}
