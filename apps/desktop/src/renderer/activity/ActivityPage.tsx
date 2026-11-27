import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import type { ActivityItem, Notification } from '@omni/api-contract';
import { todayLocal } from '@omni/client-core';
import { seesRequests, type RequestPowers } from '@omni/client-core/requests';
import { useLocale } from '../app/Providers';
import { failureOf, useFailureText, type Failure } from '../app/failure';
import { useDateText } from '../calendar/dates';
import { fetchNotification, formatWhen, markRead } from '../inbox/api';
import { InboxItem } from '../inbox/InboxItem';
import { DecideDialog, doneTitle } from '../requests/DecideDialog';
import { RequestCard, type DecideMode } from '../requests/RequestCard';
import { RequestRow } from '../requests/RequestRow';
import { RequestWindow } from '../requests/RequestWindow';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { useFeedback } from '../ui/FeedbackDialog';
import { Spinner } from '../ui/Spinner';
import { TitleIcon } from '../ui/TitleIcon';
import { fetchActivity, type ActingRole, type ActivityFilter } from './api';
import '../inbox/inbox.css';
import '../requests/requests.css';
import './activity.css';

const ZONE = 'Asia/Jerusalem';

export interface ActivityPageProps {
  branchId: string;
  role: ActingRole;
  /** What the acting role may do with requests: the Requests chip shows only when it holds a request permission. */
  powers: RequestPowers;
  ownStaffId: string | undefined;
  /** A notice to open and mark read, from a clicked Windows notification. null or absent: none. */
  openId?: string | null;
  /** Asks App to read the Activity count again (after a notice or request is opened, marked read or decided). */
  onCountChange: () => void;
  /** The "Open appointment" and "Open tour" buttons of a notice whose target is an appointment or a tour. Hidden when absent. */
  onOpenTarget?: (target: { kind: string; id: string }) => void;
}

const PAGE = 30;
const MAX_PAGE = 100;
const keyOf = (i: ActivityItem) => `${i.type}:${i.id}`;
/** [list] followed by the rows of [page] it does not hold yet. */
const appendPage = (list: ActivityItem[], page: ActivityItem[]) => {
  const held = new Set(list.map(keyOf));
  return [...list, ...page.filter((i) => !held.has(keyOf(i)))];
};

/**
 * Activity (S17, D529): notices and credit requests in one newest-first list under day headings, with the chips All, Unread and
 * Requests. A notice opens beside the list and is marked read once; an open request is a card its decider answers with the
 * round buttons, a decided one a compact row; either opens the request window. The count is main's, so every change asks App.
 */
export function ActivityPage({ branchId, role, powers, ownStaffId, openId = null, onCountChange, onOpenTarget }: ActivityPageProps) {
  const { t, lang } = useLocale();
  const failureText = useFailureText();
  const dateText = useDateText();
  const { success } = useFeedback();
  const showRequests = seesRequests(powers);

  const [chosen, setChosen] = useState<ActivityFilter>('all');
  // The chip goes back to All when the acting role changes (D380).
  const [roleSeen, setRoleSeen] = useState(role);
  if (role !== roleSeen) {
    setRoleSeen(role);
    setChosen('all');
  }
  const filter: ActivityFilter = chosen === 'requests' && !showRequests ? 'all' : chosen;

  const [items, setItems] = useState<ActivityItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(openId);
  const [fetched, setFetched] = useState<Notification | null>(null);
  const [gone, setGone] = useState(false);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [acting, setActing] = useState<{ id: string; mode: DecideMode } | null>(null);
  const marked = useRef(new Set<string>());
  const latest = useRef(0);
  const countChanged = useRef(onCountChange);
  countChanged.current = onCountChange;

  // Bumped by every fresh list (a new branch, role or chip): a Load more answer for an older list is dropped.
  const generation = useRef(0);
  const itemsHeld = useRef<ActivityItem[]>([]);
  itemsHeld.current = items;
  // Bumped each time a read of the list (fresh or plain) applies its rows and cursor: a Load more answer that lands after one
  // was applied no longer follows the list, however early that read began.
  const applied = useRef(0);
  // Bumped when a Load more applies its page: a plain reload that began before it, and so asked for fewer rows than the list
  // now holds, applies nothing and reads again at the new depth.
  const extended = useRef(0);

  /**
   * Reads the list. A fresh list (a new branch, role or chip) reads one page of 30 and replaces what is held. A plain reload
   * reads from the newest row as many rows as are held (at least 30), in pages of at most 100, each after the previous page's
   * cursor, and stops when the API has no more, a page comes back short, or that many rows are read. The rows read replace the
   * list and the cursor is the last page's, so the list keeps its length and, when new rows arrived, the oldest held rows wait
   * behind Load more. If a request fails, nothing is applied and the list stays as it was. If a Load more applied its page
   * while this read was out, the depth it fixed at its start is stale: it applies nothing and reads again at the current depth.
   */
  const load = useCallback(
    async (fresh: boolean) => {
      const mine = ++latest.current;
      const extendedAtStart = extended.current;
      const target = Math.max(PAGE, fresh ? 0 : itemsHeld.current.length);
      const rows: ActivityItem[] = [];
      let from: string | undefined;
      let next: string | null = null;
      let r: Awaited<ReturnType<typeof fetchActivity>>;
      for (;;) {
        const limit = Math.min(MAX_PAGE, target - rows.length);
        r = await fetchActivity(branchId, role, filter, from, limit);
        if (mine !== latest.current) return;
        if (!r.ok) break;
        rows.push(...r.data.data);
        next = r.data.page.has_more ? r.data.page.next_cursor : null;
        if (next === null || r.data.data.length < limit || rows.length >= target) break;
        from = next;
      }
      if (!fresh && extended.current !== extendedAtStart) {
        void load(false);
        return;
      }
      setFailure(failureOf(r));
      if (r.ok) {
        setItems([...new Map(rows.map((i) => [keyOf(i), i] as const)).values()]);
        setCursor(next);
        applied.current += 1;
      }
      setLoaded(true);
    },
    [branchId, role, filter],
  );

  // A new branch, role or chip starts a fresh list; a plain reload keeps what is shown until the answer comes.
  useEffect(() => {
    generation.current += 1;
    marked.current.clear();
    setItems([]);
    setCursor(null);
    setLoaded(false);
    setLoadingMore(false);
    void load(true);
  }, [load]);
  // The list is current whenever the window is brought back (for example from a Windows notification).
  useEffect(() => {
    const onFocus = () => void load(false);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  useEffect(() => {
    if (openId) setSelectedId(openId);
  }, [openId]);

  const stamp = useCallback((id: string, readAt: string) => {
    setItems((list) =>
      list.map((i) => (i.type === 'notice' && i.id === id && i.notice ? { ...i, attention: false, notice: { ...i.notice, read_at: readAt } } : i)),
    );
    setFetched((n) => (n && n.id === id ? { ...n, read_at: readAt } : n));
  }, []);

  /** Marks one notice read, once per list, then asks for the count; a failed call leaves it unread until the next open. */
  const markNotice = useCallback(
    async (id: string) => {
      if (marked.current.has(id)) return;
      marked.current.add(id);
      const r = await markRead(branchId, role, id);
      if (r.ok) stamp(id, r.data.read_at);
      else marked.current.delete(id);
      countChanged.current();
    },
    [branchId, role, stamp],
  );

  // A notice that is not in the loaded page (an old pop-up clicked in Windows) is read on its own. One about a request opens
  // that request's window; any other shows beside the list.
  const inList = selectedId ? items.some((i) => i.type === 'notice' && i.id === selectedId) : false;
  useEffect(() => {
    setGone(false);
    setFetched(null);
    if (!selectedId || !loaded || inList) return;
    let live = true;
    void fetchNotification(branchId, role, selectedId).then((r) => {
      if (!live) return;
      if (!(r.ok && r.data)) {
        setGone(true);
        return;
      }
      const n = r.data;
      if (n.target.kind === 'credit_request' && showRequests) {
        setRequestId(n.target.id);
        setSelectedId(null);
        if (n.read_at === null) void markNotice(n.id);
      } else setFetched(n);
    });
    return () => {
      live = false;
    };
  }, [selectedId, loaded, inList, branchId, role, showRequests, markNotice]);

  const detail: Notification | null =
    (selectedId ? (items.find((i) => i.type === 'notice' && i.id === selectedId)?.notice ?? fetched) : null) ?? null;
  useEffect(() => {
    if (detail && detail.read_at === null) void markNotice(detail.id);
  }, [detail, markNotice]);

  const more = async () => {
    if (!cursor) return;
    const mine = generation.current;
    const seen = applied.current;
    setLoadingMore(true);
    const r = await fetchActivity(branchId, role, filter, cursor);
    if (mine !== generation.current) return;
    setLoadingMore(false);
    // A reload that landed meanwhile set the list and the cursor: this older page no longer follows them.
    if (seen !== applied.current) return;
    setFailure(failureOf(r));
    if (!r.ok) return;
    setItems((list) => appendPage(list, r.data.data));
    // The rows held at once, not at the next render: a reload that lands before that render reads again at this depth.
    itemsHeld.current = appendPage(itemsHeld.current, r.data.data);
    setCursor(r.data.page.has_more ? r.data.page.next_cursor : null);
    extended.current += 1;
  };

  /** Opening a request marks each unread notice that was folded into its row, then reads the list and the count again. */
  const openRequest = (item: ActivityItem) => {
    setRequestId(item.id);
    if (item.notice_ids.length === 0) return;
    void Promise.all(item.notice_ids.map((id) => markRead(branchId, role, id))).then(() => {
      void load(false);
      countChanged.current();
    });
  };
  const requestsChanged = () => {
    countChanged.current();
    void load(false);
  };

  const now = useMemo(() => Temporal.Now.instant(), [items]);
  const today = todayLocal();
  const yesterday = today.subtract({ days: 1 });
  const groups = useMemo(() => {
    const out: { key: string; day: Temporal.PlainDate; rows: ActivityItem[] }[] = [];
    for (const item of items) {
      const day = Temporal.Instant.from(item.at).toZonedDateTimeISO(ZONE).toPlainDate();
      const key = day.toString();
      const last = out[out.length - 1];
      if (last && last.key === key) last.rows.push(item);
      else out.push({ key, day, rows: [item] });
    }
    return out;
  }, [items]);
  const dayLabel = (d: Temporal.PlainDate) =>
    d.equals(today) ? t('activity.dayToday') : d.equals(yesterday) ? t('activity.dayYesterday') : dateText.day(d);

  const chips: { name: ActivityFilter; label: string }[] = [
    { name: 'all', label: t('activity.filterAll') },
    { name: 'unread', label: t('activity.filterUnread') },
    ...(showRequests ? [{ name: 'requests' as const, label: t('requests.title') }] : []),
  ];
  const emptyText = filter === 'unread' ? t('activity.emptyUnread') : filter === 'requests' ? t('activity.emptyRequests') : t('activity.empty');
  const unreadTag = <span className="inbox-unread">{t('inbox.unread')}</span>;

  const row = (item: ActivityItem) => {
    if (item.type === 'notice' && item.notice) {
      return <InboxItem key={keyOf(item)} item={item.notice} selected={item.id === selectedId} onSelect={setSelectedId} />;
    }
    const r = item.request;
    if (!r) return null;
    const unread = item.notice_ids.length > 0;
    if (r.state === 'open') {
      return (
        <div key={keyOf(item)} className="act-request" data-unread={unread || undefined}>
          <RequestCard request={r} role={role} powers={powers} ownStaffId={ownStaffId} now={now} onAct={(mode) => setActing({ id: r.id, mode })} />
          <div className="act-request-foot">
            {unread ? unreadTag : <span />}
            <Button variant="quiet" onClick={() => openRequest(item)}>
              {t('requests.open')}
            </Button>
          </div>
        </div>
      );
    }
    return (
      <div key={keyOf(item)} className="act-request-row" data-unread={unread || undefined}>
        <RequestRow request={r} onOpen={() => openRequest(item)} />
        {unread ? unreadTag : null}
      </div>
    );
  };

  return (
    <section className="inbox" aria-labelledby="activity-title">
      <div className="inbox-list">
        <h1 id="activity-title" className="inbox-title page-title">
          <TitleIcon name="bell" />
          {t('activity.title')}
        </h1>
        <div className="act-chips" role="group" aria-label={t('activity.title')}>
          {chips.map((c) => (
            <button
              key={c.name}
              type="button"
              className="act-chip"
              data-testid={`activity-chip-${c.name}`}
              aria-pressed={filter === c.name}
              onClick={() => setChosen(c.name)}
            >
              {c.label}
            </button>
          ))}
        </div>
        {failure ? <Banner tone="danger">{failureText(failure)}</Banner> : null}
        {!loaded && !failure ? <Spinner /> : null}
        {loaded && !failure && items.length === 0 ? <p className="inbox-empty">{emptyText}</p> : null}
        {groups.map((g) => (
          <div key={g.key} className="act-group">
            <h2 className="act-day">{dayLabel(g.day)}</h2>
            <div className="act-rows">{g.rows.map(row)}</div>
          </div>
        ))}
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
            {showRequests && detail.target.kind === 'credit_request' ? (
              <Button variant="primary" onClick={() => setRequestId(detail.target.id)}>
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
      {requestId ? (
        <RequestWindow
          branchId={branchId}
          role={role}
          id={requestId}
          powers={powers}
          ownStaffId={ownStaffId}
          onDecided={requestsChanged}
          onClose={() => {
            setRequestId(null);
            requestsChanged();
          }}
        />
      ) : null}
      {acting ? (
        <DecideDialog
          branchId={branchId}
          role={role}
          request={items.find((i) => i.type === 'request' && i.id === acting.id)?.request ?? null}
          mode={acting.mode}
          onStale={() => load(false)}
          onClose={() => setActing(null)}
          onDone={() => {
            const mode = acting.mode;
            setActing(null);
            success(t(doneTitle(mode)));
            requestsChanged();
          }}
        />
      ) : null}
    </section>
  );
}
