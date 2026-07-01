import { Zap } from 'lucide-react';
import { formatTime } from '../lib/format';

export default function PosActivityFeed({
  activity,
  emptyMessage = 'No HotelPOS orders yet. Fire an order and bump it on KDS to see stock change here.',
  compact = false,
}: {
  activity: { id: string; dishName: string; quantity: number; loggedAt: string; category?: string }[];
  emptyMessage?: string;
  compact?: boolean;
}) {
  if (!activity?.length) {
    return (
      <div style={{
        padding: compact ? '12px 14px' : '20px',
        background: 'var(--surface-2, #F8FAFC)',
        borderRadius: 10,
        border: '1px dashed var(--border)',
        textAlign: 'center',
      }}>
        <Zap size={compact ? 16 : 20} style={{ color: 'var(--text-muted)', marginBottom: 6 }} />
        <p style={{ fontSize: compact ? '0.8125rem' : '0.875rem', color: 'var(--text-muted)', margin: 0, lineHeight: 1.5 }}>
          {emptyMessage}
        </p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? 6 : 8 }}>
      {activity.map((a) => (
        <div key={a.id} style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: compact ? '8px 10px' : '10px 12px',
          background: 'rgba(29,78,216,0.06)', borderRadius: 8,
          border: '1px solid rgba(29,78,216,0.12)',
        }}>
          <div style={{
            width: 28, height: 28, borderRadius: 6, background: '#1D4ED8',
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}>
            <Zap size={14} color="#fff" />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: '0.875rem' }}>
              {a.dishName}
              <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}> × {a.quantity}</span>
            </div>
            {a.category && !compact && (
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{a.category}</div>
            )}
          </div>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', flexShrink: 0 }}>
            {formatTime(a.loggedAt)}
          </span>
        </div>
      ))}
    </div>
  );
}
