import type { ActingRole } from '@omni/api-client';
import type { CardBody, Certificate, StaffCard } from '@omni/api-contract';
import { isManagerFamily } from '@omni/booking-domain';
import { normalizeSocialLink, PROFILE_LIMITS, SOCIAL_PLATFORMS, type MediaPurpose } from '@omni/booking-domain/profile';
import { useRef, useState } from 'react';
import type { PreparedRef } from '../../shared/bridge';
import type { Failure } from '../app/failure';
import { useBridge, useT } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Dialog } from '../ui/Dialog';
import { FileDrop } from '../ui/FileDrop';
import { RemoteImage } from '../ui/RemoteImage';
import { TextArea } from '../ui/TextArea';
import { TextField } from '../ui/TextField';
import { useMediaFailureText, useUpload } from '../ui/useUpload';
import { CertificateEditor } from './CertificateEditor';
import { linkValid, SocialLinksField } from './SocialLinksField';
import { useExpiryReload } from './useBranch';
import { useCardSave } from './useCardSave';

type SlotName = 'photo' | 'background';
type Slot = { status: 'idle' } | { status: 'ready'; ref: PreparedRef } | { status: 'removed' };
const PURPOSE: Record<SlotName, MediaPurpose> = { photo: 'staff_photo', background: 'staff_background' };

const sorted = (links: { platform: string; url: string }[]) =>
  links
    .map((l) => `${l.platform}|${l.url}`)
    .sort()
    .join('\n');

/**
 * Edits one staff card in a wide dialog (the phone's `CardEditor`). `owner` is the card's own person; `manager` is a
 * manager on someone else's card, who gives a reason, can only turn the phone off, and never sees it while it is off.
 * Pictures upload only on Save; the save sends only what changed. A certificate change is its own write, as on the phone.
 */
export function CardEditorDialog({
  card,
  mode,
  branchId,
  role,
  reload,
  close,
}: {
  card: StaffCard;
  mode: 'owner' | 'manager';
  branchId: string;
  role: ActingRole;
  reload: { card: () => void; team: () => void };
  close: () => void;
}) {
  const t = useT();
  const bridge = useBridge();
  const failureText = useMediaFailureText();
  const { upload } = useUpload(role);
  const save = useCardSave(branchId, card.staff_id, role, reload.card);
  const imageExpired = useExpiryReload(reload.card);
  const manager = mode === 'manager';
  // Every staff role has a photo and certificates on its own card; the background stays with the trainer, the consultant and the manager family.
  const backgroundAllowed = role === 'trainer' || role === 'consultant' || isManagerFamily(role);

  const [bio, setBio] = useState(card.bio ?? '');
  const [phone, setPhone] = useState(card.phone_visible ?? false);
  const [links, setLinks] = useState<Record<string, string>>(() => Object.fromEntries(card.social_links.map((l) => [l.platform, l.url])));
  const [serverLinkErrors, setServerLinkErrors] = useState<Record<string, boolean>>({});
  const [slots, setSlots] = useState<Record<SlotName, Slot>>({ photo: { status: 'idle' }, background: { status: 'idle' } });
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const reasonBox = useRef<HTMLDivElement>(null);
  const [working, setWorking] = useState(false);
  const [uploadFailure, setUploadFailure] = useState<Failure | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [removing, setRemoving] = useState<Certificate | null>(null);
  const busy = useRef(false);
  // The media_id of each slot's picture once uploaded, so a Save retried after a network failure sends the same body
  // (and the same Idempotency-Key) instead of uploading again. Cleared when the slot's choice changes.
  const uploaded = useRef<Partial<Record<SlotName, string>>>({});

  const mediaLocked = !card.media_complete;
  const reasonText = reason.trim();
  const filledLinks = SOCIAL_PLATFORMS.filter((p) => (links[p] ?? '').trim() !== '');
  const linksInvalid = filledLinks.some((p) => !linkValid(p, links[p]!));
  const nextLinks = linksInvalid
    ? []
    : filledLinks.map((p) => ({ platform: p, url: (normalizeSocialLink(p, links[p]!.trim()) as { ok: true; url: string }).url }));

  const bioChanged = bio.trim() !== (card.bio ?? '').trim();
  const phoneChanged = phone !== (card.phone_visible ?? false);
  const linksChanged = !linksInvalid && sorted(nextLinks) !== sorted(card.social_links);
  const slotsChanged = slots.photo.status !== 'idle' || slots.background.status !== 'idle';
  const changed = bioChanged || phoneChanged || linksChanged || slotsChanged;

  const certBusy = save.patch.pending || save.remove.pending || save.add.pending;
  const canSave = changed && !linksInvalid && !working && !certBusy;

  const setSlot = (name: SlotName, slot: Slot) => {
    const old = slots[name];
    delete uploaded.current[name];
    if (old.status === 'ready') void bridge.media.discard(old.ref.token);
    setSlots((s) => ({ ...s, [name]: slot }));
  };

  // A manager's action without a reason is not greyed out: the press explains it under the field and focuses it.
  const needsReason = () => {
    if (!manager || reasonText !== '') return false;
    setReasonError(true);
    reasonBox.current?.querySelector('input')?.focus();
    return true;
  };
  const withReason = <T extends object>(b: T) => (manager ? { ...b, reason: reasonText } : b);

  async function onSave() {
    if (!canSave || busy.current || needsReason()) return;
    busy.current = true;
    setWorking(true);
    setUploadFailure(null);
    setServerLinkErrors({});
    try {
      const ids: Partial<Record<SlotName, string>> = {};
      try {
        for (const name of ['photo', 'background'] as const) {
          const slot = slots[name];
          if (slot.status !== 'ready') continue;
          let id = uploaded.current[name];
          if (!id) {
            id = await upload(slot.ref, PURPOSE[name]);
            uploaded.current[name] = id;
          }
          ids[name] = id;
        }
      } catch (e) {
        // The chosen pictures stay; the next Save uploads only the ones that did not finish.
        return setUploadFailure(e as Failure);
      }
      const body: CardBody = { expected_version: card.version };
      if (bioChanged) body.bio = bio.trim() === '' ? null : bio.trim();
      if (phoneChanged) body.phone_visible = phone;
      if (linksChanged) body.social_links = nextLinks;
      for (const name of ['photo', 'background'] as const) {
        const key = name === 'photo' ? 'photo_media_id' : 'background_media_id';
        if (ids[name]) body[key] = ids[name]!;
        else if (slots[name].status === 'removed') body[key] = null;
      }
      const r = await save.save.submit(manager ? { ...body, reason: reasonText } : body);
      if (r?.ok) {
        reload.card();
        reload.team();
        close();
      } else if (r && !r.ok && 'problem' in r && r.problem.code === 'LINK_INVALID') {
        const marked: Record<string, boolean> = {};
        for (const f of r.problem.fieldErrors) {
          const m = /^social_links\.(\d+)/.exec(f.field);
          const platform = m ? filledLinks[Number(m[1])] : undefined;
          if (platform) marked[platform] = true;
        }
        setServerLinkErrors(marked);
      }
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }

  const certificates = [...card.certificates].sort((a, b) => a.position - b.position);
  const writeCert = async (go: () => Promise<unknown>) => {
    if (certBusy || needsReason()) return;
    await go();
  };
  const patch = (c: Certificate, change: { title?: string; position?: number }) =>
    save.patch.submit({ id: c.id, body: withReason({ ...change, expected_version: c.version }) });

  const slotView = (name: SlotName) => {
    const slot = slots[name];
    const stored = name === 'photo' ? card.photo : card.background;
    const has = slot.status === 'removed' ? false : slot.status === 'ready' || stored !== null;
    const label = t(name === 'photo' ? 'cardEdit.photo' : 'cardEdit.background');
    let current = null;
    if (slot.status === 'ready' && slot.ref.thumbDataUrl) {
      current = <img className={`ce-pic ce-pic-${name}`} data-testid={`${name}-preview`} src={slot.ref.thumbDataUrl} alt={label} />;
    } else if (slot.status === 'idle' && stored) {
      current = (
        <span className={`ce-pic ce-pic-${name}`}>
          <RemoteImage media={stored} variant={name === 'photo' ? 'small' : 'full'} keep={card.hidden !== true && (name === 'photo' ? card.photo_hidden : card.background_hidden) !== true} alt={label} fallback={null} onExpired={imageExpired} />
        </span>
      );
    }
    return (
      <div className="ce-section" key={name}>
        <FileDrop kind="photo" label={label} current={current} disabled={mediaLocked || working} onChosen={(c) => setSlot(name, { status: 'ready', ref: c.file })} />
        {mediaLocked ? <p className="ce-help">{t('branch.mediaUnavailable')}</p> : null}
        {/* A stored photo is replaced, never removed (D505); only a newly picked one is dropped back. */}
        {(name === 'photo' ? slot.status === 'ready' : has) ? (
          <Button variant="quiet" disabled={mediaLocked || working} onClick={() => setSlot(name, name === 'photo' ? { status: 'idle' } : { status: 'removed' })} data-testid={`${name}-remove`}>
            {t('media.remove')}
          </Button>
        ) : null}
      </div>
    );
  };

  const linkProblem =
    save.save.failure?.kind === 'problem' && save.save.failure.code === 'LINK_INVALID' && Object.keys(serverLinkErrors).length > 0;
  const shown = uploadFailure ?? (linkProblem ? null : save.save.failure);
  const certFailure = save.patch.failure ?? (removing ? null : save.remove.failure);
  const showPhoneSwitch = !manager || card.phone_visible === true;
  const title = manager ? `${t('cardEdit.title')} · ${card.display_name}` : t('cardEdit.title');

  return (
    <>
      <Dialog
        open
        size="wide"
        title={title}
        onClose={close}
        closeDisabled={working || certBusy}
        actions={
          <>
            <Button variant="quiet" onClick={close} disabled={working}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" icon="save" busy={working || save.save.pending} disabled={!canSave} onClick={() => void onSave()} data-testid="card-save">
              {t('cardEdit.save')}
            </Button>
          </>
        }
      >
        <div className="ce">
          {shown ? <Banner tone="danger">{failureText(shown)}</Banner> : null}
          <div className="ce-media">
            {slotView('photo')}
            {backgroundAllowed ? slotView('background') : null}
          </div>
          <TextArea label={t('cardEdit.bio')} value={bio} onChange={setBio} maxLength={PROFILE_LIMITS.bioMax} />
          {showPhoneSwitch ? (
            <div className="ce-section">
              <label className="ce-check">
                <input
                  type="checkbox"
                  data-testid="phone-switch"
                  checked={phone}
                  // A manager can only turn it off; once off it stays off until the owner turns it on.
                  disabled={manager && !phone}
                  onChange={(e) => setPhone(e.target.checked)}
                />
                {t('cardEdit.showPhone')}
              </label>
              <p className="ce-help">{t('cardEdit.showPhoneHelp')}</p>
            </div>
          ) : null}
          <div className="ce-section">
            <h3 className="br-subtitle">{t('cardEdit.links')}</h3>
            <SocialLinksField
              values={links}
              serverErrors={serverLinkErrors}
              onChange={(p, v) => {
                setLinks((l) => ({ ...l, [p]: v }));
                setServerLinkErrors((s) => ({ ...s, [p]: false }));
              }}
            />
          </div>
          <div className="ce-section">
            <h3 className="br-subtitle">{t('card.certificates')}</h3>
            {certFailure ? <Banner tone="danger">{failureText(certFailure)}</Banner> : null}
            <ul className="ce-certs">
              {certificates.map((c, i) => (
                <li key={c.id} className="ce-cert" data-testid={`cert-${c.id}`}>
                  <span className="ce-certthumb">
                    <RemoteImage media={c.preview} keep={card.hidden !== true && c.hidden !== true} alt="" fallback={null} onExpired={imageExpired} />
                  </span>
                  {renaming?.id === c.id ? (
                    <div className="ce-rename">
                      <TextField
                        label={t('certificate.titleLabel')}
                        required
                        value={renaming.title}
                        maxLength={PROFILE_LIMITS.certificateTitleMax}
                        onChange={(e) => setRenaming({ id: c.id, title: e.target.value })}
                      />
                      <Button
                        variant="primary"
                        icon="save"
                        busy={save.patch.pending}
                        disabled={certBusy || renaming.title.trim() === ''}
                        data-testid={`cert-rename-save-${c.id}`}
                        onClick={() =>
                          void writeCert(async () => {
                            const r = await patch(c, { title: renaming.title.trim() });
                            if (r?.ok) {
                              setRenaming(null);
                              reload.card();
                            }
                          })
                        }
                      >
                        {t('cardEdit.save')}
                      </Button>
                    </div>
                  ) : (
                    <span className="ce-certname">{c.title}</span>
                  )}
                  <span className="ce-row">
                    <Button
                      variant="quiet"
                      disabled={certBusy || i === 0}
                      data-testid={`cert-up-${c.id}`}
                      onClick={() => void writeCert(async () => void ((await patch(c, { position: c.position - 1 }))?.ok && reload.card()))}
                    >
                      {t('certificate.moveUp')}
                    </Button>
                    <Button
                      variant="quiet"
                      disabled={certBusy || i === certificates.length - 1}
                      data-testid={`cert-down-${c.id}`}
                      onClick={() => void writeCert(async () => void ((await patch(c, { position: c.position + 1 }))?.ok && reload.card()))}
                    >
                      {t('certificate.moveDown')}
                    </Button>
                    <Button
                      variant="quiet"
                      disabled={certBusy}
                      data-testid={`cert-rename-${c.id}`}
                      onClick={() => {
                        if (!needsReason()) setRenaming({ id: c.id, title: c.title });
                      }}
                    >
                      {t('certificate.rename')}
                    </Button>
                    <Button
                      variant="danger"
                      disabled={certBusy}
                      data-testid={`cert-remove-${c.id}`}
                      onClick={() => {
                        if (needsReason()) return;
                        save.remove.reset();
                        setRemoving(c);
                      }}
                    >
                      {t('certificate.remove')}
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
            {adding ? (
              <CertificateEditor
                role={role}
                save={save}
                reason={manager ? reasonText : undefined}
                onDone={() => {
                  setAdding(false);
                  reload.card();
                }}
              />
            ) : certificates.length < PROFILE_LIMITS.certificatesMax ? (
              <Button
                variant="secondary"
                disabled={mediaLocked || certBusy}
                icon="add"
                data-testid="cert-add"
                onClick={() => {
                  if (!needsReason()) setAdding(true);
                }}
              >
                {t('certificate.add')}
              </Button>
            ) : null}
          </div>
          {manager ? (
            <div ref={reasonBox}>
              <TextField
                label={t('cardEdit.reason')}
                required
                value={reason}
                maxLength={500}
                data-testid="reason-input"
                error={reasonError && reasonText === '' ? t('common.reasonRequired') : undefined}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (e.target.value.trim()) setReasonError(false);
                }}
              />
            </div>
          ) : null}
        </div>
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        title={t('certificate.remove')}
        body={t('certificate.removeConfirm')}
        confirmLabel={t('certificate.remove')}
        tone="danger"
        pending={save.remove.pending}
        failure={save.remove.failure}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          const c = removing;
          if (!c) return;
          void save.remove.submit({ id: c.id, body: withReason({ expected_version: c.version }) }).then((r) => {
            if (r?.ok) {
              setRemoving(null);
              reload.card();
            }
          });
        }}
      />
    </>
  );
}
