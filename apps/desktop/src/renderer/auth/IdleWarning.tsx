import { useEffect, useState } from 'react';
import { useBridge, useLocale } from '../app/Providers';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';

/**
 * Main fires the warning once with 60 s or less left; this component counts down by itself. "Stay signed in"
 * tells main to cancel the sign-out. Main ends the session at zero, and the App then returns to the sign-in screen.
 */
export function IdleWarning() {
  const { t } = useLocale();
  const bridge = useBridge();
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => bridge.idle.onWarning((s) => setLeft(Math.max(0, Math.min(60, Math.ceil(s))))), [bridge]);

  const open = left !== null;
  useEffect(() => {
    if (!open) return;
    const id = setInterval(() => setLeft((s) => (s === null ? s : Math.max(0, s - 1))), 1000);
    return () => clearInterval(id);
  }, [open]);

  const stay = () => {
    setLeft(null);
    void bridge.idle.stay();
  };

  return (
    <Dialog open={open} title={t('idle.title')} onClose={() => (open ? stay() : undefined)}>
      <div className="idle-body">
        <p className="auth-text" aria-live="polite">
          {t('idle.body', { seconds: left ?? 0 })}
        </p>
        <div className="auth-actions">
          <Button variant="primary" autoFocus onClick={stay}>
            {t('idle.stay')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
