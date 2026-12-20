import { Link } from '@tanstack/react-router';
import { SlidersHorizontalIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { wordmarkBlack, wordmarkLight } from '@/lib/brand';

// Fixed phase, no random values or background timer. This is a brand illustration.
const signal = Array.from({ length: 102 }, (_, index) => {
  const x = index / 101;
  const pulse = (centre: number, width: number) => Math.exp(-(((x - centre) / width) ** 2));
  const energy = pulse(0.23, .08) * 32 + pulse(.51, .095) * 72 + pulse(.71, .06) * 29 + pulse(.84, .04) * 18;
  return 3 + energy * (.45 + .55 * Math.cos(index * .51) ** 2);
});

export function LocalHeader() {
  const { t } = useTranslation();
  return (
    <div className="vc-local-banner">
      <div>
        <h2 aria-label="VoiceCheapStudio" translate="no">
          <img className="block w-full dark:hidden" src={wordmarkBlack} alt="" />
          <img className="hidden w-full dark:block" src={wordmarkLight} alt="" />
        </h2>
        <Link to="/settings/models">
          <SlidersHorizontalIcon size={15} aria-hidden="true" />
          {t('models.pack_title')}
        </Link>
      </div>
      <svg viewBox="0 0 616 170" aria-hidden="true" fill="none">
        {signal.map((height, index) => (
          <path
            key={index}
            d={`M${5 + index * 6} ${85 - height} v${height * 2}`}
            stroke="currentColor"
            strokeWidth="3.5"
            strokeLinecap="round"
            opacity={0.28 + Math.min(height / 55, 0.72)}
          />
        ))}
      </svg>
    </div>
  );
}
