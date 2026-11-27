import type { BranchInfo, BranchInfoBody } from '@omni/api-contract';
import { phoneForEditing, readPhoneField } from '@omni/client-core';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useFailureText, type Failure } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import type { Chosen } from '../../shared/bridge';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FileDrop } from '../ui/FileDrop';
import { Icon } from '../ui/Icon';
import { RemoteImage } from '../ui/RemoteImage';
import { PhoneField } from '../ui/PhoneField';
import { TextField } from '../ui/TextField';
import { useMediaFailureText, useUpload } from '../ui/useUpload';
import { saveBranchInfo, type ActingRole } from './api';
import { useHeldTokens } from './useHeldTokens';
import './branchEdit.css';

const ADDRESS_MAX = 300;
type PhoneName = 'whatsapp' | 'service';
const PHONES: PhoneName[] = ['whatsapp', 'service'];
const PHONE_LABEL = { whatsapp: 'branchEdit.whatsappPhone', service: 'branchEdit.servicePhone' } as const;

// What the manager did to the background: nothing, chose a new file (uploaded on Save), or removed the stored one.
type Background = { status: 'keep' } | { status: 'new'; chosen: Chosen; mediaId: string | null } | { status: 'removed' };

export type BranchInfoDialogProps = {
  branchId: string;
  role: ActingRole;
  info: BranchInfo;
  /** A VERSION_CONFLICT: re-read the branch page so the next press sends the new version; the input stays. */
  onConflict: () => void;
  /** The stored background's link expired: re-read the branch page. */
  onImageExpired: () => void;
  onDone: () => void;
  onClose: () => void;
};

/**
 * Manager editor for the branch page text, phones and background (the phone's edit-info). A chosen background is
 * uploaded when Save is pressed, before the page is saved; if the save then fails, the next press reuses the upload.
 * The gallery and the map pin have their own dialogs.
 */
export function BranchInfoDialog({ branchId, role, info, onConflict, onImageExpired, onDone, onClose }: BranchInfoDialogProps) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const mediaText = useMediaFailureText();
  const { upload } = useUpload(role);
  const { hold, release } = useHeldTokens();
  const [addressHe, setAddressHe] = useState(info.address_he);
  const [addressEn, setAddressEn] = useState(info.address_en);
  const [phones, setPhones] = useState<Record<PhoneName, string>>({
    whatsapp: phoneForEditing(info.phones.whatsapp?.e164 ?? ''),
    service: phoneForEditing(info.phones.customer_service?.e164 ?? ''),
  });
  const [blurred, setBlurred] = useState<Record<PhoneName, boolean>>({ whatsapp: false, service: false });
  const [background, setBackground] = useState<Background>({ status: 'keep' });
  const [uploading, setUploading] = useState(false);
  const [uploadFailure, setUploadFailure] = useState<Failure | null>(null);
  const working = useRef(false);

  const { submit, pending, failure, reset } = useSubmit<BranchInfoBody, BranchInfo>(async (body, m) => {
    const r = await saveBranchInfo(branchId, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') onConflict();
    return r;
  });

  const mediaLocked = !info.media_complete;
  const stored = (name: PhoneName) => (name === 'whatsapp' ? info.phones.whatsapp?.e164 : info.phones.customer_service?.e164) ?? null;
  const phoneRequired = (name: PhoneName) => name === 'whatsapp';
  const phoneOk = (name: PhoneName) => {
    const v = phones[name].trim();
    return v === '' ? !phoneRequired(name) : readPhoneField(v, stored(name)) !== null;
  };
  const e164 = (name: PhoneName) => (phones[name].trim() === '' ? null : readPhoneField(phones[name].trim(), stored(name)));
  const textOk = (v: string) => v.trim().length >= 1 && v.trim().length <= ADDRESS_MAX;
  const valid = textOk(addressHe) && textOk(addressEn) && PHONES.every(phoneOk);
  const busy = pending || uploading;
  const hasBackground = background.status === 'removed' ? false : background.status === 'new' || info.background !== null;

  const choose = (chosen: Chosen) => {
    if (background.status === 'new') release(background.chosen.file.token);
    hold(chosen.file.token);
    setUploadFailure(null);
    setBackground({ status: 'new', chosen, mediaId: null });
  };
  // The trash disappears with the picture; focus goes to the drop area's Choose file button that replaces it, not to the page.
  const refocus = useRef<HTMLElement | null>(null);
  const remove = (e: MouseEvent<HTMLButtonElement>) => {
    if (background.status === 'new') release(background.chosen.file.token);
    setUploadFailure(null);
    refocus.current = e.currentTarget.closest<HTMLElement>('.filedrop');
    setBackground({ status: 'removed' });
  };
  useEffect(() => {
    const drop = refocus.current;
    refocus.current = null;
    drop?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
  }, [background]);

  const save = async () => {
    if (!valid || working.current) return;
    working.current = true;
    try {
      // `background_media_id` is sent only when the manager changed it; leaving it out keeps the stored background.
      const body: BranchInfoBody = {
        address_he: addressHe.trim(),
        address_en: addressEn.trim(),
        customer_service_phone_e164: e164('service'),
        whatsapp_phone_e164: e164('whatsapp'),
        expected_version: info.version,
      };
      if (background.status === 'removed') body.background_media_id = null;
      if (background.status === 'new') {
        let mediaId = background.mediaId;
        if (mediaId === null) {
          setUploading(true);
          setUploadFailure(null);
          try {
            mediaId = await upload(background.chosen.file, 'branch_background');
          } catch (e) {
            setUploadFailure(typeof e === 'object' && e !== null && 'kind' in e ? (e as Failure) : { kind: 'other' });
            return;
          } finally {
            setUploading(false);
          }
          const reserved = mediaId;
          setBackground((b) => (b.status === 'new' ? { ...b, mediaId: reserved } : b));
        }
        body.background_media_id = mediaId;
      }
      const r = await submit(body);
      if (r?.ok) onDone();
    } finally {
      working.current = false;
    }
  };
  const close = () => {
    reset();
    onClose();
  };

  const phoneField = (name: PhoneName) => (
    <PhoneField
      key={name}
      label={t(PHONE_LABEL[name])}
      required={phoneRequired(name)}
      value={phones[name]}
      onValueChange={(held) => {
        setPhones((p) => ({ ...p, [name]: held }));
        setBlurred((b) => ({ ...b, [name]: false }));
      }}
      onBlur={() => setBlurred((b) => ({ ...b, [name]: true }))}
      {...(blurred[name] && !phoneOk(name) ? { error: t('branchEdit.phoneInvalid') } : {})}
    />
  );

  const shownText = uploadFailure ? mediaText(uploadFailure) : failure ? failureText(failure) : null;
  const thumb = t('branchEdit.background');
  const picture =
    background.status === 'new' ? (
      background.chosen.file.thumbDataUrl ? <img className="be-thumb" src={background.chosen.file.thumbDataUrl} alt={thumb} /> : null
    ) : background.status === 'keep' && info.background ? (
      <RemoteImage className="be-thumb" media={info.background} keep alt={thumb} fallback={null} onExpired={onImageExpired} />
    ) : null;
  // With a background and media allowed, the picture carries a trash (start) and a pencil (end) over its top edge.
  const controls = hasBackground && !mediaLocked;
  return (
    <Dialog
      open
      size="wide"
      title={t('branchEdit.title')}
      onClose={close}
      closeDisabled={busy}
      actions={
        <>
          <Button variant="quiet" onClick={close} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="save" busy={busy} disabled={!valid} onClick={() => void save()}>
            {t('branchEdit.save')}
          </Button>
        </>
      }
    >
      <div className="be-form">
        {shownText ? <Banner tone="danger">{shownText}</Banner> : null}
        <TextField required label={t('branchEdit.addressHe')} value={addressHe} maxLength={ADDRESS_MAX} dir="rtl" onChange={(e) => setAddressHe(e.target.value)} />
        <TextField required label={t('branchEdit.addressEn')} value={addressEn} maxLength={ADDRESS_MAX} dir="ltr" onChange={(e) => setAddressEn(e.target.value)} />
        {PHONES.map(phoneField)}
        {mediaLocked ? <Banner>{t('branch.mediaUnavailable')}</Banner> : null}
        <FileDrop
          kind="photo"
          label={thumb}
          disabled={mediaLocked || busy}
          onChosen={choose}
          current={picture}
          {...(controls
            ? {
                overlay: ({ choose: openFiles, busy: reading }: { choose: () => void; busy: boolean }) => (
                  <div className="be-bg">
                    {picture}
                    <div className="be-bg-controls">
                      <button type="button" className="be-bg-btn" aria-label={t('media.remove')} disabled={busy || reading} onClick={remove}>
                        <Icon name="trash" size={24} tone={false} />
                      </button>
                      <button type="button" className="be-bg-btn" aria-label={t('branchEdit.backgroundEdit')} disabled={busy || reading} onClick={openFiles}>
                        <Icon name="pencil-simple" size={24} tone={false} />
                      </button>
                    </div>
                  </div>
                ),
              }
            : {})}
        />
      </div>
    </Dialog>
  );
}
