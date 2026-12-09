import { useEffect, useState } from 'react';
import { AlertTriangle, Bell, CheckCheck, CheckCircle2, ExternalLink, XCircle } from 'lucide-react';
import { apiGet, apiPatch } from '../../api/client';
import { EmptyState, formatDateTime } from '../../components/StatusIndicator';
import type { NotificationItem } from '../../types';

export function CustomerNotificationsView({
  onNotificationsRead,
  onInspectClaim,
}: {
  onNotificationsRead: () => void;
  onInspectClaim: (claimId: number) => void;
}) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    apiGet<{ notifications: NotificationItem[] }>('/api/customer/notifications')
      .then((res) => setItems(res.notifications))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const markRead = async (id: number) => {
    try {
      await apiPatch(`/api/customer/notifications/${id}/read`);
      setItems((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
      onNotificationsRead();
    } catch {
      // Handled gracefully if session expired or request failed
    }
  };

  const markAllRead = async () => {
    try {
      await apiPatch('/api/customer/notifications/read-all');
      setItems((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      onNotificationsRead();
    } catch {
      // Handled gracefully if session expired or request failed
    }
  };

  if (loading) {
    return <div className="h-56 rounded-2xl tl-card animate-pulse max-w-4xl" />;
  }

  if (items.length === 0) {
    return (
      <EmptyState
        icon={Bell}
        title="No notifications yet"
        description="Updates on claim submissions, verification results, admin reviews, and refunds will appear here."
      />
    );
  }

  const unreadCount = items.filter((i) => i.is_read === 0).length;

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="tl-card rounded-2xl px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-xs">
          <Bell className="w-4 h-4 text-blue-600" />
          <span className="font-medium text-slate-900">
            {unreadCount} unread notification{unreadCount === 1 ? '' : 's'}
          </span>
          <span className="text-slate-300">·</span>
          <span className="text-slate-500 font-mono-tabular">{items.length} total</span>
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={markAllRead}
            className="tl-btn-secondary inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer"
          >
            <CheckCheck className="w-3.5 h-3.5 text-blue-600" />
            <span>Mark all read</span>
          </button>
        )}
      </div>

      <div className="tl-card rounded-2xl divide-y divide-slate-200 overflow-hidden">
        {items.map((n) => {
          const iconMap = {
            success: { Icon: CheckCircle2, cls: 'text-emerald-600 bg-emerald-50 border-emerald-200' },
            warning: { Icon: AlertTriangle, cls: 'text-amber-600 bg-amber-50 border-amber-200' },
            error: { Icon: XCircle, cls: 'text-rose-600 bg-rose-50 border-rose-200' },
            info: { Icon: Bell, cls: 'text-blue-600 bg-blue-50 border-blue-200' },
          };
          const style = iconMap[n.type] || iconMap.info;
          const Icon = style.Icon;

          return (
            <div
              key={n.id}
              className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 transition-colors hover:bg-slate-50 ${
                n.is_read === 0 ? 'bg-blue-50/40' : ''
              }`}
            >
              <div className="flex items-start gap-3.5 flex-1 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${style.cls}`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                    <span className="break-words">{n.title}</span>
                    {n.is_read === 0 && (
                      <span className="text-[10px] font-mono-tabular font-semibold px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-700">
                        UNREAD
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed break-words">{n.message}</p>
                  <div className="text-[11px] font-mono-tabular text-slate-400 pt-0.5">
                    {formatDateTime(n.created_at)}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 pt-1 sm:pt-0">
                {n.claim_id && (
                  <button
                    type="button"
                    onClick={() => onInspectClaim(n.claim_id!)}
                    className="tl-btn-secondary flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>Open Claim</span>
                  </button>
                )}
                {n.is_read === 0 && (
                  <button
                    type="button"
                    onClick={() => markRead(n.id)}
                    className="flex-1 sm:flex-initial min-h-[44px] sm:min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-xs font-medium text-slate-700 transition-colors cursor-pointer"
                  >
                    Mark read
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
