import type { ReactNode } from 'react';
import { useBrand } from '../app/Providers';
import { Backdrop } from './Backdrop';
import logoUrl from '../ui/brand/gymbro-logo.svg';
import './auth.css';

/**
 * The shared frame of every pre-app screen: the amber backdrop, a drag strip for the window, and one solid card.
 * The card is --bg with --text, so text is black on white or white on black and never sits on the yellow itself.
 */
export function AuthCard({
  title,
  lead,
  wide = false,
  children,
}: {
  title: string;
  lead?: string | undefined;
  wide?: boolean;
  children: ReactNode;
}) {
  // The logo shows under the GymBro brand only (D373, D475).
  const showLogo = useBrand() === 'gymbro';
  return (
    <div className="auth-screen">
      <Backdrop />
      <div className="auth-drag" />
      <main className={`auth-card${wide ? ' auth-card-wide' : ''}`}>
        {showLogo ? (
          <img className="auth-wordmark" src={logoUrl} alt="GymBro" draggable={false} />
        ) : null}
        <h1 className="auth-title">{title}</h1>
        {lead ? <p className="auth-lead">{lead}</p> : null}
        {children}
      </main>
    </div>
  );
}
