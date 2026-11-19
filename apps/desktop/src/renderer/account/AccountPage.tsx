import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { formatPhone } from '@omni/client-core';
import type { Me } from '@omni/api-contract';
import { legalLinks } from '@omni/client-core/legal';
import { holdsManagerFamily } from '@omni/client-core/staff';
import { useBridge, useLocale, type ThemePreference } from '../app/Providers';
import type { BridgeResult } from '../../shared/bridge';
import type { StaffRole } from '../app/actingRole';
import { answerMayBeLost, failureOf, useFailureText, type Failure } from '../app/failure';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icons';
import { AppointmentColours } from './AppointmentColours';
import { ChangePin } from './ChangePin';
import { saveThemePreference } from './themePreference';
import './account.css';
import { TitleIcon } from '../ui/TitleIcon';

type Lang = 'he' | 'en';
type Form = 'masculine' | 'feminine' | 'prefer_not_to_say';
type Change = { language: Lang } | { form_of_address: Form };

const IDLE_OPTIONS = Array.from({ length: 24 }, (_, i) => (i + 1) * 5); // 5..120 in steps of 5 (D252)

export interface AccountPageProps {
  me: Me;
  branchId: string;
  /** The acting branch's staff_display_name from /me; null when the server sent none. */
  displayName: string | null;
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

/** The icon before each appearance choice; the device choice shows the device this app runs on, a monitor here. */
const THEME_ICONS: Record<ThemePreference, IconName> = { light: 'sun', dark: 'moon', system: 'desktop' };

/** Name, acting role, phone, form of address, role switch, PIN, idle time; then Display (appearance, language), the appointment colours and sign-out. */
export function AccountPage({ me, branchId: _branchId, displayName, acting, themePreference, onThemePreferenceChange, onMeChanged }: AccountPageProps) {
  const { t } = useLocale();
  const queryClient = useQueryClient();
  const bridge = useBridge();
  const failureText = useFailureText();
  const [error, setError] = useState<Failure | null>(null);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [idle, setIdle] = useState<number | null>(null);
  const [idleSaved, setIdleSaved] = useState(false);
  // The last preferences write, for the Idempotency-Key rule of `useSubmit`: after an answer that may be lost the same body keeps its key.
  const lastWrite = useRef<{ json: string; key: string; lost: boolean } | null>(null);
  // The account version the server refused (VERSION_CONFLICT) and its error, while the re-read that should have replaced it did not bring a newer one.
  const refused = useRef<{ version: number; failure: Failure } | null>(null);

  // Anyone holding a manager-family role at any branch may change (D336) the PC setting; main checks it again (403 FORBIDDEN).
  const isManager = holdsManagerFamily(me);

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
      if (refused.current?.version === version) {
        // The last conflict's re-read did not bring a newer version: read again, and send nothing until the version is a new one.
        const fresh = await onMeChanged();
        version = fresh ? fresh.account_version : version;
        if (version === refused.current.version) {
          setError(refused.current.failure);
          return;
        }
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const body = { ...change, expected_version: version };
        const json = JSON.stringify(body);
        const prev = lastWrite.current;
        const key = prev && prev.lost && prev.json === json ? prev.key : crypto.randomUUID();
        lastWrite.current = { json, key, lost: false };
        const r = await bridge.api.call('patchPreferences', body, { idempotencyKey: key });
        lastWrite.current = answerMayBeLost(r) ? { json, key, lost: true } : null;
        if (r.ok) {
          refused.current = null;
          await onMeChanged();
          // Names come in the viewer's language: every list reads again.
          if ('language' in change) void queryClient.invalidateQueries();
          return;
        }
        const failure = failureOfResult(r);
        if ('problem' in r && r.problem.code === 'VERSION_CONFLICT') {
          if (attempt === 0) {
            const fresh = await onMeChanged();
            if (fresh && fresh.account_version !== version) {
              version = fresh.account_version;
              continue;
            }
          }
          refused.current = { version, failure };
        }
        setError(failure);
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
      <h1 id="account-title" className="account-title page-title">
        <TitleIcon name="gear-six" />
        {t('settings.title')}
      </h1>
      {error ? <Banner tone="danger" onDismiss={() => setError(null)}>{failureText(error)}</Banner> : null}

      {displayName ? (
        <p className="account-name" data-testid="account-name">
          {displayName}
        </p>
      ) : null}
      {acting.role ? (
        <p className="account-role" data-testid="account-role">
          {t(`account.role.${acting.role}`)}
        </p>
      ) : null}
      {phone ? (
        <div className="account-group">
          <span className="account-label">{t('account.phone')}</span>
          <bdi dir="ltr" className="account-phone">
            {formatPhone(phone)}
          </bdi>
        </div>
      ) : null}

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

      {me.pin_set === true ? <ChangePin /> : null}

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

      {/* Display is a section of its own, so the heading covers the appearance and the language and nothing after. */}
      <section className="account-section" aria-labelledby="account-display">
        <h2 id="account-display" className="account-heading">
          {t('settings.display')}
        </h2>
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
                <Icon name={THEME_ICONS[value]} size={16} />
                {label}
              </button>
            ))}
          </div>
        </div>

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
      </section>

      <AppointmentColours />

      <div className="account-legal">
        <a className="btn btn-quiet" data-legal="privacy" href={legalLinks.privacy} target="_blank" rel="noreferrer">
          {t('legal.privacy')}
        </a>
        <a className="btn btn-quiet" data-legal="terms" href={legalLinks.terms} target="_blank" rel="noreferrer">
          {t('legal.terms')}
        </a>
      </div>

      <div>
        <Button busy={signingOut} data-sign-out onClick={() => void signOut()}>
          {t('account.signOut')}
        </Button>
      </div>
    </section>
  );
}
