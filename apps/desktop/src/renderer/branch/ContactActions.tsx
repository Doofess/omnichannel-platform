import type { BranchInfo, BranchPhone } from '@omni/api-contract';
import { formatPhone } from '@omni/client-core';
import { useT } from '../app/Providers';
import { WhatsAppLink } from '../ui/WhatsAppButton';
import { CopyButton } from './CopyButton';

function PhoneRow({ label, phone }: { label: string; phone: BranchPhone }) {
  return (
    <div className="ca-phone" data-testid={`phone-${phone.e164}`}>
      <WhatsAppLink href={phone.whatsapp_url}>
        {label}{' '}
        <bdi dir="ltr" className="ca-number">
          {formatPhone(phone.e164)}
        </bdi>
      </WhatsAppLink>
      <CopyButton text={phone.e164} />
    </div>
  );
}

/**
 * The map links (only with a verified pin), the customer-service row and the branch's WhatsApp link (the phone's `ContactActions`).
 * Customer service is a green WhatsApp chat link (an empty start, `https://` only) holding the label and the number, with Copy
 * beside it: a desktop PC has no dialler, so `tel:` is never opened. Links are plain anchors; main's
 * window open handler decides what reaches the browser. Apple Maps is the iPhone's button and is left out.
 */
export function ContactActions({ info }: { info: BranchInfo }) {
  const t = useT();
  const { customer_service } = info.phones;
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
      {customer_service?.whatsapp_url.startsWith('https://') ? <PhoneRow label={t('branch.customerService')} phone={customer_service} /> : null}
      {info.whatsapp_url ? (
        <div className="ca-row">
          <WhatsAppLink href={info.whatsapp_url}>{t('appointments.messageBranch')}</WhatsAppLink>
        </div>
      ) : null}
    </div>
  );
}
