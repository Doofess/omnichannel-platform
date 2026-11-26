import { googleMapsCheckHref, parseMapsLink } from '@omni/client-core';
import type { BranchInfo, BranchLocationBody } from '@omni/api-contract';
import { useState } from 'react';
import { useFailureText } from '../app/failure';
import { useLocale } from '../app/Providers';
import { useSubmit } from '../app/useSubmit';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Dialog } from '../ui/Dialog';
import { TextField } from '../ui/TextField';
import { saveBranchLocation, type ActingRole } from './api';
import { MapPicker } from './MapPicker';
import './branchEdit.css';

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** A coordinate field's number, or null when it is empty, not a number or out of range. */
function readCoordinate(text: string, limit: number): number | null {
  if (text.trim() === '') return null;
  const n = Number(text.trim());
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

export type LocationDialogProps = {
  branchId: string;
  role: ActingRole;
  info: BranchInfo;
  /** A VERSION_CONFLICT: re-read the branch page so the next press sends the new version; the input stays. */
  onConflict: () => void;
  onDone: () => void;
  onClose: () => void;
};

/**
 * Manager editor for the map pin (D264; the phone's edit-location): a pasted Google Maps link, the latitude and
 * longitude fields and a click on the map all set the same pin. Save sends the coordinates (and the Google place a pasted link named) with the page's version;
 * Remove pin sends `null` after a confirmation.
 */
export function LocationDialog({ branchId, role, info, onConflict, onDone, onClose }: LocationDialogProps) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const [lat, setLat] = useState(info.location ? String(info.location.lat) : '');
  const [lng, setLng] = useState(info.location ? String(info.location.lng) : '');
  const [paste, setPaste] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  // The Google place a pasted link named; any other way of setting the pin drops it, since the pin is no longer that place.
  const [placeRef, setPlaceRef] = useState<string | null>(info.location?.google_place_id ?? null);
  const [removing, setRemoving] = useState(false);

  const { submit, pending, failure, reset } = useSubmit<BranchLocationBody, BranchInfo>(async (body, m) => {
    const r = await saveBranchLocation(branchId, body, role, m);
    if (!r.ok && 'problem' in r && r.problem.code === 'VERSION_CONFLICT') onConflict();
    return r;
  });

  const latN = readCoordinate(lat, 90);
  const lngN = readCoordinate(lng, 180);
  const pin = latN !== null && lngN !== null ? { lat: round6(latN), lng: round6(lngN) } : null;

  const setPinText = (p: { lat: number; lng: number }) => {
    setLat(String(round6(p.lat)));
    setLng(String(round6(p.lng)));
  };
  const onPaste = (text: string) => {
    setPaste(text);
    setPlaceRef(null);
    if (text.trim() === '') {
      setPasteError(null);
      return;
    }
    const parsed = parseMapsLink(text);
    if (parsed.ok) {
      setPasteError(null);
      setPinText(parsed);
      setPlaceRef(parsed.placeRef ?? null);
    } else {
      setPasteError(t(parsed.reason === 'short' ? 'branch.location.shortLink' : 'branch.location.unrecognised'));
    }
  };
  const onMapPick = (la: number, ln: number) => {
    setPinText({ lat: la, lng: ln });
    setPlaceRef(null);
    setPaste('');
    setPasteError(null);
  };

  const write = async (location: BranchLocationBody['location']) => {
    const r = await submit({ location, expected_version: info.version });
    if (r?.ok) onDone();
  };
  const close = () => {
    reset();
    onClose();
  };

  return (
    <>
      <Dialog
        open
        size="wide"
        title={t('branchEdit.locationTitle')}
        onClose={close}
        closeDisabled={pending}
        actions={
          <>
            {info.location ? (
              <Button variant="danger" className="be-remove" disabled={pending} onClick={() => setRemoving(true)}>
                {t('branch.location.remove')}
              </Button>
            ) : null}
            <Button variant="quiet" onClick={close} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" icon="save" busy={pending} disabled={pin === null} onClick={() => void write(pin && { ...pin, ...(placeRef ? { google_place_id: placeRef } : {}) })}>
              {t('branchEdit.save')}
            </Button>
          </>
        }
      >
        <div className="be-form">
          {failure && !removing ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
          <MapPicker lat={pin?.lat ?? null} lng={pin?.lng ?? null} onPick={onMapPick} />
          <p className="be-hint">{t('branch.location.clickHint')}</p>
          <TextField
            label={t('branch.location.paste')}
            value={paste}
            onChange={(e) => onPaste(e.target.value)}
            {...(pasteError ? { error: pasteError } : {})}
          />
          <div className="be-pair">
            <TextField
              required
              label={t('branch.location.lat')}
              inputMode="decimal"
              dir="ltr"
              value={lat}
              onChange={(e) => {
                setLat(e.target.value);
                setPlaceRef(null);
                setPasteError(null);
              }}
            />
            <TextField
              required
              label={t('branch.location.lng')}
              inputMode="decimal"
              dir="ltr"
              value={lng}
              onChange={(e) => {
                setLng(e.target.value);
                setPlaceRef(null);
                setPasteError(null);
              }}
            />
          </div>
          {pin ? (
            <a className="btn btn-secondary be-check" href={googleMapsCheckHref(pin.lat, pin.lng, placeRef ?? undefined)} target="_blank" rel="noreferrer">
              {t('branch.location.check')}
            </a>
          ) : (
            <Button className="be-check" disabled>
              {t('branch.location.check')}
            </Button>
          )}
        </div>
      </Dialog>
      <ConfirmDialog
        open={removing}
        title={t('branch.location.removeTitle')}
        body={t('branch.location.removeConfirm')}
        confirmLabel={t('branch.location.remove')}
        tone="danger"
        pending={pending}
        failure={failure}
        onConfirm={() => void write(null)}
        onClose={() => {
          reset();
          setRemoving(false);
        }}
      />
    </>
  );
}
