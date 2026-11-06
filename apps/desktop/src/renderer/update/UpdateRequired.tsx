import { useState } from 'react';
import { useT } from '../app/Providers';
import { AuthCard } from '../auth/AuthCard';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { UpdateProgress } from './UpdateProgress';
import type { UpdateHandle } from './useUpdate';
import './update.css';

/** The API refused this version. Nothing else is reachable; the only way on is an update. */
export function UpdateRequired({ update }: { update: UpdateHandle }) {
  const t = useT();
  const [rereading, setRereading] = useState(false);
  const state = update.status?.state ?? { kind: 'none' as const };
  const hasVersion = 'version' in state;
  const busy = state.kind === 'downloading' || state.kind === 'installing';
  const retry = async () => {
    setRereading(true);
    try {
      await update.refresh();
    } finally {
      setRereading(false);
    }
  };
  return (
    <AuthCard title={t('update.requiredTitle')} lead={t('update.requiredBody')}>
      <div className="auth-form">
        <UpdateProgress state={state} />
        {hasVersion ? (
          <div className="auth-actions">
            <Button variant="primary" busy={busy} onClick={() => void update.install()}>
              {t('update.confirm')}
            </Button>
          </div>
        ) : (
          <>
            <Banner tone="info">{t('update.requiredNone')}</Banner>
            <div className="auth-actions">
              <Button variant="primary" busy={rereading} onClick={() => void retry()}>
                {t('update.retry')}
              </Button>
            </div>
          </>
        )}
      </div>
    </AuthCard>
  );
}
