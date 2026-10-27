import type { ReactNode } from 'react';
import { useT } from '../app/Providers';
import './ui.css';

export type BannerTone = 'info' | 'success' | 'danger';

export function Banner({
  tone = 'info',
  onDismiss,
  children,
}: {
  tone?: BannerTone;
  onDismiss?: () => void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <div className={`banner banner-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <div className="banner-text">{children}</div>
      {onDismiss ? (
        <button type="button" className="banner-dismiss" onClick={onDismiss}>
          {t('shell.dismiss')}
        </button>
      ) : null}
    </div>
  );
}
