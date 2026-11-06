import type { UpdateState } from '../../shared/bridge';
import { useT } from '../app/Providers';
import { AuthCard } from '../auth/AuthCard';
import { UpdateProgress } from './UpdateProgress';
import './update.css';

/** Shown before sign-in while the app checks for, downloads and installs a newer version. */
export function StartupUpdate({ state }: { state: UpdateState }) {
  const t = useT();
  return (
    <AuthCard title={t('update.startTitle')}>
      {state.kind === 'downloading' || state.kind === 'installing' ? (
        <UpdateProgress state={state} />
      ) : (
        <progress className="update-bar" aria-label={t('update.startTitle')} />
      )}
    </AuthCard>
  );
}
