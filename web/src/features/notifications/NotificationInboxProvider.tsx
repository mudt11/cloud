import { createContext, useContext, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useMatch } from 'react-router';
import { ApiError } from '../../shared/api/client';
import type { BankNotification, NotificationListResponse } from '../../shared/api/contracts';
import { useRetryAfter } from '../../shared/api/useRetryAfter';
import { useSession } from '../../shared/session/SessionProvider';
import { listNotifications, markNotificationRead } from './notification-api';

export const notificationsPath = '/thong-bao';
export const adminNotificationsPath = '/quan-tri/thong-bao';
const refreshIntervalMs = 20_000;

interface InboxQuery {
  page: number;
  unreadOnly: boolean;
}

interface InboxResult {
  query: InboxQuery;
  response?: NotificationListResponse;
  error?: string;
}

interface NotificationInbox {
  unreadCount?: number;
  query: InboxQuery;
  response?: NotificationListResponse;
  listError?: string;
  readError?: string;
  readingId?: string;
  retrySeconds: number;
  showUnreadOnly: (unreadOnly: boolean) => void;
  goToPage: (page: number) => void;
  refresh: () => void;
  markRead: (notification: BankNotification) => Promise<void>;
}

const InboxContext = createContext<NotificationInbox | null>(null);

export function NotificationInboxProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const inInbox = useMatch(session?.user.role === 'ADMIN' ? adminNotificationsPath : notificationsPath) !== null;
  const accessToken = session?.accessToken;
  const [query, setQuery] = useState<InboxQuery>({ page: 1, unreadOnly: false });
  const [result, setResult] = useState<InboxResult>();
  const [unreadCount, setUnreadCount] = useState<number>();
  const [readingId, setReadingId] = useState<string>();
  const [readError, setReadError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const pendingRead = useRef<Promise<BankNotification> | undefined>(undefined);
  const mutationVersion = useRef(0);
  const blockedUntil = useRef(0);
  const retry = useRetryAfter();
  const current = result?.query === query ? result : undefined;

  function rememberRateLimit(error: unknown) {
    if (error instanceof ApiError && error.retryAfterSeconds) {
      blockedUntil.current = Date.now() + error.retryAfterSeconds * 1_000;
      retry.start(error.retryAfterSeconds);
    }
  }

  const recordLoadDelay = useEffectEvent(rememberRateLimit);

  useEffect(() => () => { pendingRead.current = undefined; }, []);

  useEffect(() => {
    if (!accessToken) return;
    const token = accessToken;
    let active = true;
    let loading = false;

    async function load() {
      if (!active || loading || pendingRead.current || Date.now() < blockedUntil.current) return;
      loading = true;
      const version = mutationVersion.current;
      try {
        const response = await listNotifications(token, inInbox ? query : { pageSize: 1 });
        if (!active || version !== mutationVersion.current) return;
        setUnreadCount(response.meta.unreadCount);
        if (!inInbox) return;

        const lastPage = Math.max(1, response.meta.totalPages);
        if (query.page > lastPage) {
          setQuery((previous) => previous === query ? { ...previous, page: lastPage } : previous);
          return;
        }
        setResult({ query, response });
      } catch (error) {
        if (!active || version !== mutationVersion.current) return;
        recordLoadDelay(error);
        if (inInbox) {
          const message = error instanceof ApiError ? error.message : 'Vui lòng kiểm tra kết nối rồi thử lại.';
          setResult((previous) => ({ query, response: previous?.query === query ? previous.response : undefined, error: message }));
        }
      } finally {
        loading = false;
      }
    }

    function loadWhenVisible() {
      if (document.visibilityState !== 'hidden') void load();
    }

    loadWhenVisible();
    const interval = window.setInterval(loadWhenVisible, refreshIntervalMs);
    window.addEventListener('focus', loadWhenVisible);
    document.addEventListener('visibilitychange', loadWhenVisible);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', loadWhenVisible);
      document.removeEventListener('visibilitychange', loadWhenVisible);
    };
  }, [accessToken, inInbox, query, revision]);

  function changeQuery(next: InboxQuery) {
    if (pendingRead.current || Date.now() < blockedUntil.current) return;
    setReadError(undefined);
    setQuery((previous) => previous.page === next.page && previous.unreadOnly === next.unreadOnly ? previous : next);
  }

  function refresh() {
    if (pendingRead.current || Date.now() < blockedUntil.current) return;
    setResult((previous) => previous?.error ? { ...previous, error: undefined } : previous);
    setRevision((previous) => previous + 1);
  }

  async function markRead(notification: BankNotification) {
    if (!accessToken || notification.readAt !== null || pendingRead.current || Date.now() < blockedUntil.current) return;

    const request = markNotificationRead(accessToken, notification.id);
    pendingRead.current = request;
    mutationVersion.current += 1;
    setReadingId(notification.id);
    setReadError(undefined);
    try {
      const updated = await request;
      if (pendingRead.current !== request) return;

      setResult((previous) => {
        if (!previous?.response) return previous;
        const items = previous.response.data.items.flatMap((item) => {
          if (item.id !== updated.id) return [item];
          return previous.query.unreadOnly ? [] : [updated];
        });
        return { ...previous, response: { ...previous.response, data: { items } } };
      });
    } catch (error) {
      if (pendingRead.current !== request) return;
      rememberRateLimit(error);
      setReadError(error instanceof ApiError ? error.message : 'Vui lòng thử lại thao tác đánh dấu đã đọc.');
    } finally {
      if (pendingRead.current === request) {
        pendingRead.current = undefined;
        setReadingId(undefined);
        setRevision((previous) => previous + 1);
      }
    }
  }

  const inbox: NotificationInbox = {
    unreadCount,
    query,
    response: current?.response,
    listError: current?.error,
    readError,
    readingId,
    retrySeconds: retry.seconds,
    showUnreadOnly: (unreadOnly) => changeQuery({ page: 1, unreadOnly }),
    goToPage: (page) => changeQuery({ ...query, page }),
    refresh,
    markRead,
  };

  return <InboxContext.Provider value={inbox}>{children}</InboxContext.Provider>;
}

export function useNotificationInbox() {
  const inbox = useContext(InboxContext);
  if (!inbox) throw new Error('NotificationInboxProvider is required.');
  return inbox;
}
