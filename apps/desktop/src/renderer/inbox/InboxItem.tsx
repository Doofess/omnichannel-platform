import type { Notification } from '@omni/api-contract';
import { useLocale } from '../app/Providers';
import { formatWhen } from './api';

/** One row of the list. Unread is said in words as well as shown by weight, so it never relies on colour alone. */
export function InboxItem({
  item,
  selected,
  onSelect,
}: {
  item: Notification;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const { t, lang } = useLocale();
  const unread = item.read_at === null;
  return (
    <button
      type="button"
      className="inbox-row"
      data-notification={item.id}
      data-unread={unread || undefined}
      aria-current={selected || undefined}
      onClick={() => onSelect(item.id)}
    >
      <span className="inbox-row-head">
        <span className="inbox-row-title">{item.title}</span>
        {unread ? <span className="inbox-unread">{t('inbox.unread')}</span> : null}
      </span>
      <span className="inbox-row-body">{item.body}</span>
      <span className="inbox-row-when">{formatWhen(item.created_at, lang)}</span>
    </button>
  );
}
