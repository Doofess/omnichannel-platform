import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '@omni/strings';
import type { RememberedUser, SessionEndReason } from '../../shared/bridge';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { AuthCard } from './AuthCard';
import { CodeEntry } from './CodeEntry';
import { DeskSignIn } from './DeskSignIn';
import { PhoneSignIn } from './PhoneSignIn';
import { PinEntry, type CodeWhy } from './PinEntry';
import { Remembered } from './Remembered';
import { isFailure, useSendCounts } from './support';

type View = 'tiles' | 'pin' | 'quick' | 'phone' | 'desk';

/**
 * The window before anyone is signed in (D376-D379). A remembered photo opens its PIN boxes; anyone else, or "sign in
 * with a phone number", gets the phone number and WhatsApp code, with reception as the way in without a code.
 * `onSignedIn` fires once the person is proved by a code, reception or their PIN. `pinReset` is true after the
 * quick code of a forgotten PIN, or reception approval of a forgotten or locked one (D391, D383), which the gate sends
 * on to choosing a new one.
 */
export function SignIn({
  onSignedIn,
  notice,
}: {
  onSignedIn: (accountId: string, opts: { pinReset: boolean }) => void;
  notice?: SessionEndReason | null | undefined;
}) {
  const { t, lang, form } = useLocale();
  const bridge = useBridge();
  const [view, setView] = useState<View>('tiles');
  const [users, setUsers] = useState<RememberedUser[] | null>(null);
  const [picked, setPicked] = useState<RememberedUser | null>(null);
  const [why, setWhy] = useState<CodeWhy>('forgot');
  const [desk, setDesk] = useState<{ phone: string; why: 'asked' | 'required' } | null>(null);
  const [dropped, setDropped] = useState(false);
  // A PIN refused with STAFF_ACCESS_OFF: the line shows here even before the session-ended event reaches `notice`.
  const [accessOff, setAccessOff] = useState(false);
  // The quick code of a remembered person did not come, so reception approves them instead and a new PIN follows.
  const [resetByDesk, setResetByDesk] = useState(false);
  // D461: codes sent per number on this attempt; it lives here so reception and the PIN screen do not reset it.
  const counts = useSendCounts();

  const refresh = useCallback(async () => {
    const r = await bridge.auth.remembered();
    setUsers(isFailure(r) ? [] : r.data);
  }, [bridge]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const unknownDevice = async () => {
    setPicked(null);
    setResetByDesk(false);
    setDropped(true);
    setView('phone');
    await refresh();
  };

  const forget = async (user: RememberedUser) => {
    await bridge.auth.forget(user.accountId);
    await refresh();
  };

  const banners = (
    <>
      {notice === 'idle' ? <Banner tone="info">{t('auth.sessionEnded.idle')}</Banner> : null}
      {notice === 'revoked' ? <Banner tone="info">{t('auth.sessionEnded.revoked')}</Banner> : null}
      {notice === 'access_off' || accessOff ? <Banner tone="info">{t('auth.sessionEnded.accessOff')}</Banner> : null}
      {notice === 'branch_signed_out' ? <Banner tone="info">{errorMessage('BRANCH_SIGNED_OUT', { lang, form })}</Banner> : null}
      {dropped ? <Banner tone="danger">{errorMessage('DESKTOP_DEVICE_UNKNOWN', { lang, form })}</Banner> : null}
    </>
  );

  if (picked && view === 'pin') {
    return (
      <PinEntry
        user={picked}
        onSignedIn={() => onSignedIn(picked.accountId, { pinReset: false })}
        onCodeInstead={(w) => {
          setWhy(w);
          setView('quick');
        }}
        onUnknownDevice={() => void unknownDevice()}
        onAccessOff={() => {
          setAccessOff(true);
          setPicked(null);
          setView('tiles');
        }}
        onBack={() => setView('tiles')}
      />
    );
  }
  if (picked && view === 'quick') {
    return (
      <CodeEntry
        start={() => bridge.auth.quickStart(picked.accountId, lang)}
        verify={(challengeId, code) => bridge.auth.quickVerify(picked.accountId, challengeId, code)}
        onVerified={() => onSignedIn(picked.accountId, { pinReset: why === 'forgot' })}
        onUnknownDevice={() => void unknownDevice()}
        knownNumber
        sends={counts.sendsTo(`account:${picked.accountId}`)}
        onSent={() => counts.sent(`account:${picked.accountId}`)}
        onRefusedSend={() => counts.refused(`account:${picked.accountId}`)}
        onDesk={() => {
          setResetByDesk(true);
          setView('phone');
        }}
        onBack={() => setView('pin')}
      />
    );
  }
  if (view === 'desk' && desk) {
    return (
      <DeskSignIn
        phoneE164={desk.phone}
        why={desk.why}
        onSignedIn={(id) => onSignedIn(id, { pinReset: resetByDesk })}
        onUseCode={() => setView(resetByDesk && picked ? 'quick' : 'phone')}
      />
    );
  }
  if (users === null) return <AuthCard title={t('signIn.title')}>{null}</AuthCard>;
  if (view === 'phone' || users.length === 0) {
    return (
      <PhoneSignIn
        notice={banners}
        counts={counts}
        deskOnly={resetByDesk}
        onBack={
          users.length > 0
            ? () => {
                setDropped(false);
                setResetByDesk(false);
                setView('tiles');
              }
            : undefined
        }
        onSignedIn={(id) => onSignedIn(id, { pinReset: false })}
        onDesk={(phone, w) => {
          setDesk({ phone, why: w });
          setView('desk');
        }}
      />
    );
  }

  return (
    <AuthCard title={t('signIn.title')} wide={users.length > 2}>
      {banners}
      <Remembered
        users={users}
        busyId={null}
        onPick={(u) => {
          setAccessOff(false); // the line was about the last person refused, not whoever picks next
          setPicked(u);
          setResetByDesk(false);
          setView('pin');
        }}
        onForget={forget}
      />
      <hr className="auth-divider" />
      <div className="auth-actions">
        <Button
          onClick={() => {
            setDropped(false);
            setAccessOff(false);
            setResetByDesk(false);
            setView('phone');
          }}
        >
          {t('signIn.phoneInstead')}
        </Button>
      </div>
    </AuthCard>
  );
}
