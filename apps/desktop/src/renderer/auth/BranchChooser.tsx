import { useState } from 'react';
import { errorMessage, type StringKey } from '@omni/strings';
import type { BranchOption } from '@omni/client-core/roles';
import type { BridgeResult } from '../../shared/bridge';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { RoleLine } from '../ui/RoleWord';
import { AuthCard } from './AuthCard';
import { CodeEntry } from './CodeEntry';
import { isFailure, problemCode } from './support';

/**
 * The branch to work in, after sign-in (two or more usable staff branches) and from Settings > Switch branch. A usable
 * row is picked and confirmed with Continue. A signed-out row asks for a new WhatsApp code of its own (the quick code of
 * this PC's person, with no reception way out) and enters that branch once it is proved. An access-off row is shown and
 * cannot be picked. The bridge's `choose` keeps the session whatever it answers.
 */
export function BranchChooser({
  options,
  preselect,
  accountId,
  onChosen,
  onSignOut,
}: {
  options: BranchOption[];
  /** The row to start on; without a usable one the first usable row. */
  preselect: string | null;
  accountId: string;
  /** The bridge accepted the choice. */
  onChosen: (branchId: string) => void;
  onSignOut: () => void;
}) {
  const { t, lang, form } = useLocale();
  const bridge = useBridge();
  const usable = options.filter((o) => o.state === 'usable');
  const [selected, setSelected] = useState<string | null>(() =>
    preselect !== null && usable.some((o) => o.branchId === preselect) ? preselect : (usable[0]?.branchId ?? null),
  );
  const [codeFor, setCodeFor] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [refused, setRefused] = useState<{ branchId: string; text: string } | null>(null);

  const refusalText = (r: Exclude<BridgeResult<unknown>, { ok: true }>): string => {
    const code = problemCode(r);
    if (code) {
      try {
        const text = errorMessage(code as Parameters<typeof errorMessage>[0], { lang, form });
        if (typeof text === 'string' && text.length > 0) return text;
      } catch {
        // A code this build has no copy for reads as the plain load failure.
      }
    }
    return t('auth.loadFailed');
  };

  /** Chooses the branch at the bridge. On success the spinner stays until the screen goes (`onChosen` moves on). */
  const choose = async (branchId: string) => {
    setChoosing(true);
    setRefused(null);
    const r = await bridge.branch.choose(branchId);
    if (isFailure(r)) {
      setChoosing(false);
      setRefused({ branchId, text: refusalText(r) });
      return;
    }
    onChosen(branchId);
  };

  const nameOf = (o: BranchOption): string => (lang === 'he' ? (o.nameHe ?? o.nameEn) : (o.nameEn ?? o.nameHe)) ?? t('branch.title');

  if (codeFor !== null) {
    const id = codeFor;
    return (
      <CodeEntry
        start={() => bridge.auth.quickStart(accountId, lang)}
        verify={(challengeId, code) => bridge.auth.quickVerify(accountId, challengeId, code)}
        onVerified={() => {
          setCodeFor(null);
          void choose(id);
        }}
        onUnknownDevice={onSignOut}
        knownNumber
        onBack={() => setCodeFor(null)}
      />
    );
  }

  return (
    <AuthCard title={t('branch.choose.title')}>
      <div className="auth-form">
        {refused ? <Banner tone="danger">{refused.text}</Banner> : null}
        <div className="branch-list">
          {options.map((o) => {
            if (o.state === 'usable') {
              return (
                <Button
                  key={o.branchId}
                  className="branch-row"
                  data-testid={`branch-row-${o.branchId}`}
                  aria-pressed={selected === o.branchId}
                  disabled={choosing}
                  onClick={() => {
                    setSelected(o.branchId);
                    setRefused(null);
                  }}
                >
                  <span className="branch-row-name" dir="auto">
                    {nameOf(o)}
                  </span>
                  <span className="branch-row-sub"><RoleLine roles={o.roles} word={(r) => t(`account.role.${r}` as StringKey)} separator=" • " /></span>
                </Button>
              );
            }
            if (o.state === 'signed_out') {
              return (
                <div key={o.branchId} className="branch-row branch-row-static" data-testid={`branch-row-${o.branchId}`}>
                  <span className="branch-row-name" dir="auto">
                    {nameOf(o)}
                  </span>
                  <span className="branch-row-sub">{errorMessage('BRANCH_SIGNED_OUT', { lang, form })}</span>
                  <Button mark="whatsapp" disabled={choosing} onClick={() => setCodeFor(o.branchId)}>
                    {t('phone.send')}
                  </Button>
                </div>
              );
            }
            return (
              <Button key={o.branchId} className="branch-row" data-testid={`branch-row-${o.branchId}`} disabled>
                <span className="branch-row-name" dir="auto">
                  {nameOf(o)}
                </span>
                <span className="branch-row-sub">{t('auth.sessionEnded.accessOff')}</span>
              </Button>
            );
          })}
        </div>
        <div className="auth-actions">
          <Button
            variant="primary"
            data-testid="branch-continue"
            busy={choosing}
            disabled={selected === null && refused === null}
            onClick={() => {
              const target = refused?.branchId ?? selected;
              if (target !== null) void choose(target);
            }}
          >
            {refused ? t('common.retry') : t('common.continue')}
          </Button>
          <Button variant="quiet" disabled={choosing} onClick={onSignOut}>
            {t('account.signOut')}
          </Button>
        </div>
      </div>
    </AuthCard>
  );
}
