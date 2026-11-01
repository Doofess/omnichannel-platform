import { useBridge, useLocale } from '../app/Providers';
import { Button } from '../ui/Button';
import { AuthCard } from './AuthCard';

/** A member-only account signed in to the staff app. */
export function StaffOnly() {
  const { t } = useLocale();
  const bridge = useBridge();
  return (
    <AuthCard title={t('auth.staffOnly.title')} lead={t('auth.staffOnly.body')}>
      <div className="auth-actions">
        <Button variant="primary" onClick={() => void bridge.auth.signOut()}>
          {t('account.signOut')}
        </Button>
      </div>
    </AuthCard>
  );
}
