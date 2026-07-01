export function formatQty(qty: number, baseUnit?: string): string {
  const unit = baseUnit ?? '';
  if (unit === 'g') return qty >= 1000 ? `${(qty / 1000).toFixed(2)} kg` : `${Math.round(qty)} g`;
  if (unit === 'ml') return qty >= 1000 ? `${(qty / 1000).toFixed(2)} L` : `${Math.round(qty)} ml`;
  if (unit === 'piece') return `${Math.round(qty)} pc`;
  return `${Math.round(qty * 100) / 100} ${unit}`.trim();
}

export function formatTime(iso: string): string {
  try {
    const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}
