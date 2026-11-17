import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Notification } from '@omni/api-contract';
import type { RequestPowers } from '@omni/client-core/requests';
import { useLocale } from '../app/Providers';
import { failureOf, useFailureText, type Failure } from '../calendar/useCalendar';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Spinner';
import { fetchInbox, fetchNotification, formatWhen, markRead, type ActingRole } from './api';
import { RequestWindow } from '../requests/RequestWindow';
import { InboxItem } from './InboxItem';
import './inbox.css';
import { TitleIcon } from '../ui/TitleIcon';

export type InboxTarget = { kind: string; id: string };

export interface InboxPageProps {
  branchId: string;
  role: ActingRole;
  /** An item to open and mark read, from a clicked Windows notification. null or absent: none. */
  openId?: string | null;
  /** The number of unread items among those loaded, whenever it changes (for the sidebar badge). */
  onUnreadChange?: (unread: number) => void;
  /** The "Open appointment" and "Open tour" buttons of an item whose target is an appointment or a tour. Hidden when absent. */
  onOpenTarget?: (target: InboxTarget) => void;
  /** The "Open request" button of an item whose target is a credit request (D327); called with the request id when pressed. Hidden when absent. */
  onOpenRequest?: (id: string) => void;
  /** What the acting role may do with the request the window opens, and who the caller is. */
  requestPowers?: RequestPowers;
  ownStaffId?: string | undefined;
}

/** The staff inbox: list on the start side, the open item on the other. Opening an unread item marks it read, once. */
export function InboxPage({ branchId, role, openId = null, onUnreadChange, onOpenTarget, onOpenRequest, requestPowers, ownStaffId }: InboxPageProps) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const [items, setItems] = useState<Notification[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(openId);
  const [fetched, setFetched] = useState<Notification | null>(null);
  const [gone, setGone] = useState(false);
  const [requestId, setRequestId] = useState<string | null>(null);
  const marked = useRef(new Set<string>());

  const load = useCallback(async () => {
    const r = await fetchInbox(branchId, role);
    setFailure(failureOf(r));
    if (r.ok) {
      setItems(r.data.data);
      setCursor(r.data.page.has_more ? r.data.page.next_cursor : null);
    }
    setLoaded(true);
  }, [branchId, role]);

  useEffect(() => {
    marked.current.clear();
    void load();
  }, [load]);
  // The list is current whenever the window is brought back (for example from a Windows notification).
  useEffect(() => {
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  useEffect(() => {
    if (openId) setSelectedId(openId);
  }, [openId]);

  const sorted = useMemo(() => [...items].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)), [items]);
  useEffect(() => {
    onUnreadChange?.(items.filter((i) => i.read_at === null).length);
  }, [items, onUnreadChange]);

  // An item that is not in the loaded page (an old notification clicked in Windows) is read on its own.
  const inList = selectedId ? items.some((i) => i.id === selectedId) : false;
  useEffect(() => {
    setGone(false);
    setFetched(null);
    if (!selectedId || !loaded || inList) return;
    let live = true;
    void fetchNotification(branchId, role, selectedId).then((r) => {
      if (!live) return;
      if (r.ok && r.data) setFetched(r.data);
      else setGone(true);
    });
    return () => {
      live = false;
    };
  }, [selectedId, loaded, inList, branchId, role]);

  const detail = (selectedId ? (items.find((i) => i.id === selectedId) ?? fetched) : null) ?? null;

  useEffect(() => {
    if (!detail || detail.read_at !== null || marked.current.has(detail.id)) return;
    const id = detail.id;
    marked.current.add(id);
    void markRead(branchId, role, id).then((r) => {
      if (!r.ok) return; // still unread on the server: it shows as unread until the next open
      const stamp = (n: Notification): Notification => (n.id === id ? { ...n, read_at: r.data.read_at } : n);
      setItems((list) => list.map(stamp));
      setFetched((n) => (n ? stamp(n) : n));
    });
  }, [detail, branchId, role]);

  const more = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    const r = await fetchInbox(branchId, role, cursor);
    setLoadingMore(false);
    setFailure(failureOf(r));
    if (!r.ok) return;
    setItems((list) => [...list, ...r.data.data.filter((n) => !list.some((x) => x.id === n.id))]);
    setCursor(r.data.page.has_more ? r.data.page.next_cursor : null);
  };

  return (
    <section className="inbox" aria-labelledby="inbox-title">
      <div className="inbox-list">
        <h1 id="inbox-title" className="inbox-title page-title">
          <TitleIcon name="notifications" />
          {t('inbox.title')}
        </h1>
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        {!loaded ? <Spinner /> : null}
        {loaded && !failure && sorted.length === 0 ? <p className="inbox-empty">{t('inbox.empty')}</p> : null}
        <div className="inbox-rows">
          {sorted.map((n) => (
            <InboxItem key={n.id} item={n} selected={n.id === selectedId} onSelect={setSelectedId} />
          ))}
        </div>
        {cursor ? (
          <Button busy={loadingMore} onClick={() => void more()}>
            {t('inbox.loadMore')}
          </Button>
        ) : null}
      </div>
      <article className="inbox-detail" aria-live="polite">
        {detail ? (
          <div data-detail={detail.id}>
            <h2 className="inbox-detail-title">{detail.title}</h2>
            <p className="inbox-detail-body">{detail.body}</p>
            <p className="inbox-row-when">{formatWhen(detail.created_at, lang)}</p>
            {onOpenTarget && detail.target.kind === 'appointment' ? (
              <Button variant="primary" onClick={() => onOpenTarget(detail.target)}>
                {t('appointments.openFromInbox')}
              </Button>
            ) : null}
            {onOpenTarget && detail.target.kind === 'tour' ? (
              <Button variant="primary" onClick={() => onOpenTarget(detail.target)}>
                {t('tours.open')}
              </Button>
            ) : null}
            {onOpenRequest && requestPowers && detail.target.kind === 'credit_request' ? (
              <Button
                variant="primary"
                onClick={() => {
                  onOpenRequest(detail.target.id);
                  setRequestId(detail.target.id);
                }}
              >
                {t('requests.open')}
              </Button>
            ) : null}
          </div>
        ) : gone ? (
          <p>{t('inbox.gone')}</p>
        ) : (
          <p className="inbox-empty">{t('inbox.select')}</p>
        )}
      </article>
      {requestId && requestPowers ? (
        <RequestWindow branchId={branchId} role={role} id={requestId} powers={requestPowers} ownStaffId={ownStaffId} onClose={() => setRequestId(null)} />
      ) : null}
    </section>
  );
}
