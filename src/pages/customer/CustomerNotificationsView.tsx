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
        description="Updates on claim submissions, AI verification, admin reviews, and refunds will appear here."
      />
    );
  }

  const unreadCount = items.filter((i) => i.is_read === 0).length;

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="tl-card rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-xs">
          <Bell className="w-4 h-4 text-violet-400" />
          <span className="font-medium text-slate-200">
            {unreadCount} unread notification{unreadCount === 1 ? '' : 's'}
          </span>
          <span className="text-slate-600">·</span>
          <span className="text-slate-400 font-mono-tabular">{items.length} total</span>
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={markAllRead}
            className="tl-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
          >
            <CheckCheck className="w-3.5 h-3.5 text-violet-300" />
            <span>Mark all read</span>
          </button>
        )}
      </div>

      <div className="tl-card rounded-2xl divide-y divide-purple-400/12 overflow-hidden">
        {items.map((n) => {
          const iconMap = {
            success: { Icon: CheckCircle2, cls: 'text-emerald-300 bg-emerald-500/12 border-emerald-500/25' },
            warning: { Icon: AlertTriangle, cls: 'text-amber-300 bg-amber-500/12 border-amber-500/25' },
            error: { Icon: XCircle, cls: 'text-rose-300 bg-rose-500/12 border-rose-500/25' },
            info: { Icon: Bell, cls: 'text-violet-300 bg-violet-500/12 border-violet-500/25' },
          };
          const style = iconMap[n.type] || iconMap.info;
          const Icon = style.Icon;

          return (
            <div
              key={n.id}
              className={`p-4 sm:p-5 flex flex-wrap items-start justify-between gap-4 transition-colors hover:bg-purple-500/[0.06] ${
                n.is_read === 0 ? 'bg-purple-500/[0.06]' : ''
              }`}
            >
              <div className="flex items-start gap-3.5 flex-1 min-w-[240px]">
                <div
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${style.cls}`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-100">
                    <span>{n.title}</span>
                    {n.is_read === 0 && (
                      <span className="text-[10px] font-mono-tabular font-semibold px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-500/35 text-violet-200">
                        UNREAD
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{n.message}</p>
                  <div className="text-[11px] font-mono-tabular text-slate-500 pt-0.5">
                    {formatDateTime(n.created_at)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {n.claim_id && (
                  <button
                    type="button"
                    onClick={() => onInspectClaim(n.claim_id!)}
                    className="tl-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-violet-300" />
                    <span>Open Claim</span>
                  </button>
                )}
                {n.is_read === 0 && (
                  <button
                    type="button"
                    onClick={() => markRead(n.id)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/60 text-xs font-medium text-slate-300 hover:text-white transition-colors cursor-pointer"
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
