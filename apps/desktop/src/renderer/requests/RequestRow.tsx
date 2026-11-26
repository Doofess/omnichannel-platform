import type { CreditRequest } from '@omni/api-contract';
import { useLocale } from '../app/Providers';
import { requestKindKey, requestName, STATE_LABEL } from './RequestCard';
import './requests.css';

/** A decided request as one row (S14): kind and name on one line, the state word at the end. The whole row opens the request. */
export function RequestRow({ request, onOpen }: { request: CreditRequest; onOpen: () => void }) {
  const { t } = useLocale();
  const stateKey = STATE_LABEL[request.state];
  return (
    <button type="button" className="rq-row" data-request={request.id} data-state={request.state} onClick={onOpen}>
      <span className="rq-row-what">
        {t(requestKindKey(request))} · {requestName(request)}
      </span>
      {stateKey ? (
        <span className="rq-state" data-state={request.state}>
          {t(stateKey)}
        </span>
      ) : null}
    </button>
  );
}
