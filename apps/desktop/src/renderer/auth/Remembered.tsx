import { useState } from 'react';
import type { RememberedUser } from '../../shared/bridge';
import { storedActingRole } from '../app/actingRole';
import { useBridge, useLocale } from '../app/Providers';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { RoleWord } from '../ui/RoleWord';

/** The branch name in the screen's language; a missing one falls back to the other, none gives null (D456). */
function branchLine(u: RememberedUser, lang: 'he' | 'en'): string | null {
  const [first, second] = lang === 'he' ? [u.branchNameHe, u.branchNameEn] : [u.branchNameEn, u.branchNameHe];
  return first || second || null;
}

/**
 * The people this PC remembers (D255): a round 72 px photo with the name under it. A tap starts the quick sign-in;
 * the small × removes the person after a confirmation. No code is needed to remove a photo.
 */
export function Remembered({
  users,
  busyId,
  onPick,
  onForget,
}: {
  users: RememberedUser[];
  busyId: string | null;
  onPick: (user: RememberedUser) => void;
  onForget: (user: RememberedUser) => Promise<void>;
}) {
  const { t, tAbout, lang } = useLocale();
  const pilot = useBridge().branch.pilotBranchId;
  const [asking, setAsking] = useState<RememberedUser | null>(null);
  const [removing, setRemoving] = useState(false);

  if (users.length === 0) return null;

  const confirm = async () => {
    if (!asking) return;
    setRemoving(true);
    await onForget(asking);
    setRemoving(false);
    setAsking(null);
  };

  return (
    <section className="remembered" aria-labelledby="remembered-heading">
      <h2 id="remembered-heading" className="remembered-heading">
        {t('auth.remembered.heading')}
      </h2>
      <div className="remembered-row">
        {users.map((u) => {
          const branch = branchLine(u, lang);
          const role = storedActingRole(u.accountId, u.lastBranchId ?? pilot, u.staffRoles, pilot);
          return (
            <div key={u.accountId} className="remembered-item">
              <button
                type="button"
                className="remembered-pick"
                data-testid="remembered-pick"
                aria-label={t('auth.remembered.pick', { name: u.displayName })}
                disabled={busyId !== null}
                onClick={() => onPick(u)}
              >
                {u.photoDataUrl ? (
                  <img className="remembered-photo" src={u.photoDataUrl} alt="" />
                ) : (
                  <Avatar name={u.displayName} size={72} />
                )}
                <span className="remembered-name" dir="auto">{u.displayName}</span>
                {branch ? (
                  <span className="remembered-branch" data-testid="remembered-branch" dir="auto">
                    {branch}
                  </span>
                ) : null}
                {role ? (
                  <span className="remembered-role" data-testid="remembered-role" dir="auto">
                    <RoleWord role={role} wrap>{tAbout(u.formOfAddress, `account.role.${role}` as const)}</RoleWord>
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                className="remembered-forget"
                data-testid="remembered-forget"
                aria-label={t('auth.remembered.forget', { name: u.displayName })}
                disabled={busyId !== null}
                onClick={() => setAsking(u)}
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          );
        })}
      </div>
      <Dialog
        open={asking !== null}
        title={asking ? t('auth.remembered.forgetTitle', { name: asking.displayName }) : ''}
        onClose={() => (removing ? undefined : setAsking(null))}
      >
        <div className="idle-body">
          <p className="auth-text">{t('auth.remembered.forgetBody')}</p>
          <div className="auth-actions">
            <Button variant="primary" busy={removing} onClick={() => void confirm()}>
              {t('auth.remembered.forgetConfirm')}
            </Button>
            <Button disabled={removing} onClick={() => setAsking(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
