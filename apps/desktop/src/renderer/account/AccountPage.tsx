import { useEffect, useState } from 'react';
import type { Me } from '@omni/api-contract';
import { rolesAt } from '@omni/client-core/roles';
import { useBridge, useLocale, type ThemePreference } from '../app/Providers';
import type { BridgeResult } from '../../shared/bridge';
import type { StaffRole } from '../app/actingRole';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { AppointmentColours } from './AppointmentColours';
import { saveThemePreference } from './themePreference';
import './account.css';

type Lang = 'he' | 'en';
type Form = 'masculine' | 'feminine' | 'prefer_not_to_say';
type Change = { language: Lang } | { form_of_address: Form };

const IDLE_OPTIONS = Array.from({ length: 24 }, (_, i) => (i + 1) * 5); // 5..120 in steps of 5 (D252)

export interface AccountPageProps {
  me: Me;
  branchId: string;
  /** The staff roles held at this branch and the one acting now; the chips show with two or more. */
  acting: { role: StaffRole | null; staffRoles: readonly StaffRole[]; setRole: (r: StaffRole) => void };
  themePreference: ThemePreference;
  /** The choice was made; the page has already stored it (see themePreference.ts). App applies it to Providers. */
  onThemePreferenceChange: (preference: ThemePreference) => void;
  /**
   * Called after language or form of address was saved, so App re-reads `me`. May resolve with the fresh Me; on a
   * version conflict the page retries once with that Me's account_version.
   */
  onMeChanged: () => Promise<Me | null | void> | void;
}

const failureOfResult = (r: BridgeResult<unknown>): Failure => failureOf(r) ?? { kind: 'other' };

/** Phone, appearance, language, form of address, the idle sign-out setting (managers only) and sign-out. */
export function AccountPage({ me, branchId: _branchId, acting, themePreference, onThemePreferenceChange, onMeChanged }: AccountPageProps) {
  const { t } = useLocale();
  const bridge = useBridge();
  const failureText = useFailureText();
  const [error, setError] = useState<Failure | null>(null);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [idle, setIdle] = useState<number | null>(null);
  const [idleSaved, setIdleSaved] = useState(false);

  // Whoever manages any branch may change the PC setting; main checks it again (403 FORBIDDEN).
  const isManager = me.branches.some((b) => rolesAt(me, b.branch_id).includes('manager'));

  useEffect(() => {
    let live = true;
    void bridge.settings.idleMinutes().then((r) => {
      if (live && r.ok) setIdle(r.data);
    });
    return () => {
      live = false;
    };
  }, [bridge]);

  const save = async (change: Change) => {
    setError(null);
    setSaving(true);
    try {
      let version = me.account_version;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const r = await bridge.api.call('patchPreferences', { ...change, expected_version: version }, { idempotencyKey: crypto.randomUUID() });
        if (r.ok) {
          await onMeChanged();
          return;
        }
        if (attempt === 0 && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') {
          const fresh = await onMeChanged();
          if (fresh) {
            version = fresh.account_version;
            continue;
          }
        }
        setError(failureOfResult(r));
        return;
      }
    } finally {
      setSaving(false);
    }
  };

  const chooseTheme = (p: ThemePreference) => {
    saveThemePreference(p);
    onThemePreferenceChange(p);
  };

  const changeIdle = async (minutes: number) => {
    setError(null);
    setIdleSaved(false);
    const r = await bridge.settings.setIdleMinutes(minutes);
    if (r.ok) {
      setIdle(r.data);
      setIdleSaved(true);
    } else {
      setError(failureOfResult(r));
    }
  };

  const signOut = async () => {
    setSigningOut(true);
    const r = await bridge.auth.signOut();
    // On success the session-ended event moves App to the sign-in screen.
    if (!r.ok) {
      setSigningOut(false);
      setError(failureOfResult(r));
    }
  };

  const themes: [ThemePreference, string][] = [
    ['light', t('account.theme.light')],
    ['dark', t('account.theme.dark')],
    ['system', t('account.theme.system')],
  ];
  const languages: Lang[] = ['he', 'en'];
  const forms: [Form, string][] = [
    ['masculine', t('account.form.masculine')],
    ['feminine', t('account.form.feminine')],
    ['prefer_not_to_say', t('account.form.preferNotToSay')],
  ];
  const phone = me.verified_phone_e164;

  return (
    <section className="account" aria-labelledby="account-title">
      <h1 id="account-title" className="account-title">
        {t('account.title')}
      </h1>
      {error ? <Banner tone="danger" onDismiss={() => setError(null)}>{failureText(error)}</Banner> : null}

      {phone ? (
        <div className="account-group">
          <span className="account-label">{t('account.phone')}</span>
          <bdi dir="ltr" className="account-phone">
            {phone.startsWith('+') ? phone : `+${phone}`}
          </bdi>
        </div>
      ) : null}

      <div className="account-group" role="group" aria-labelledby="account-theme">
        <span id="account-theme" className="account-label">
          {t('account.theme.label')}
        </span>
        <div className="account-chips">
          {themes.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="account-chip"
              data-theme-choice={value}
              aria-pressed={themePreference === value}
              onClick={() => chooseTheme(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {acting.staffRoles.length > 1 ? (
        <div className="account-group" role="group" aria-labelledby="account-roles">
          <span id="account-roles" className="account-label">
            {t('account.roles.label')}
          </span>
          <div className="account-chips">
            {acting.staffRoles.map((r) => (
              <button key={r} type="button" className="account-chip" data-acting-role={r} aria-pressed={acting.role === r} onClick={() => acting.setRole(r)}>
                {t(`account.role.${r}`)}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="account-group" role="group" aria-labelledby="account-language">
        <span id="account-language" className="account-label">
          {t('account.language.label')}
        </span>
        <div className="account-chips">
          {languages.map((value) => (
            <button
              key={value}
              type="button"
              className="account-chip"
              data-language={value}
              aria-pressed={me.language === value}
              disabled={saving}
              onClick={() => {
                if (me.language !== value) void save({ language: value });
              }}
            >
              {t(`account.language.${value}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="account-group" role="group" aria-labelledby="account-form">
        <span id="account-form" className="account-label">
          {t('account.form.label')}
        </span>
        <div className="account-chips">
          {forms.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="account-chip"
              data-form={value}
              aria-pressed={me.form_of_address === value}
              disabled={saving}
              onClick={() => {
                if (me.form_of_address !== value) void save({ form_of_address: value });
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <AppointmentColours />

      <div className="account-group">
        {isManager ? (
          <>
            <label className="account-label" htmlFor="account-idle">
              {t('account.idle.label')}
            </label>
            <select
              id="account-idle"
              className="account-select"
              data-idle
              value={idle ?? ''}
              disabled={idle === null}
              onChange={(e) => void changeIdle(Number(e.target.value))}
            >
              {idle === null ? <option value="" /> : null}
              {IDLE_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {t('account.idle.minutes', { minutes: m })}
                </option>
              ))}
            </select>
            {idleSaved ? (
              <span className="account-saved" role="status">
                {t('account.idle.saved')}
              </span>
            ) : null}
          </>
        ) : (
          <>
            <span className="account-label">{t('account.idle.label')}</span>
            <span data-idle-value>{idle === null ? '' : t('account.idle.minutes', { minutes: idle })}</span>
            <span className="account-hint">{t('account.idle.managersOnly')}</span>
          </>
        )}
      </div>

      <div>
        <Button busy={signingOut} data-sign-out onClick={() => void signOut()}>
          {t('account.signOut')}
        </Button>
      </div>
    </section>
  );
}
