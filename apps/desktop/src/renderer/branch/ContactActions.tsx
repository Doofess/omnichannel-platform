import type { BranchInfo, BranchPhone } from '@omni/api-contract';
import { useT } from '../app/Providers';
import { CopyButton } from './CopyButton';

function PhoneRow({ label, phone }: { label: string; phone: BranchPhone }) {
  return (
    <div className="ca-phone" data-testid={`phone-${phone.e164}`}>
      <span>{label}</span>
      <bdi dir="ltr" className="ca-number">
        {phone.e164}
      </bdi>
      <CopyButton text={phone.e164} />
    </div>
  );
}

/**
 * The map links (only with a verified pin), the two phone rows and the WhatsApp link (the phone's `ContactActions`).
 * Phones are text with Copy: a desktop PC has no dialler, so `tel:` is never opened. Links are plain anchors; main's
 * window open handler decides what reaches the browser. Apple Maps is the iPhone's button and is left out.
 */
export function ContactActions({ info }: { info: BranchInfo }) {
  const t = useT();
  const { reception, customer_service } = info.phones;
  return (
    <div className="ca">
      {info.map_links ? (
        <div className="ca-row">
          <a className="btn btn-secondary" href={info.map_links.google} target="_blank" rel="noreferrer">
            {t('branch.mapsGoogle')}
          </a>
          <a className="btn btn-secondary" href={info.map_links.waze} target="_blank" rel="noreferrer">
            {t('branch.mapsWaze')}
          </a>
        </div>
      ) : null}
      {reception ? <PhoneRow label={t('branch.reception')} phone={reception} /> : null}
      {customer_service ? <PhoneRow label={t('branch.customerService')} phone={customer_service} /> : null}
      {info.whatsapp_url ? (
        <div className="ca-row">
          <a className="btn btn-primary" href={info.whatsapp_url} target="_blank" rel="noreferrer">
            {t('branch.contactWhatsApp')}
          </a>
        </div>
      ) : null}
    </div>
  );
}
