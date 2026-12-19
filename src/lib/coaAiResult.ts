export function formatCoaAiResult(value?: string | null): string {
  const text = value?.trim() || "";
  const match = text.match(/^([+-]?\d+(?:\.\d+)?)\s*%?$/);
  if (!match) return text;

  const number = Number(match[1]);
  if (!Number.isFinite(number)) return text;
  const sourceDecimals = match[1].split('.')[1]?.length || 0;
  const decimals = Math.abs(number) > 0 && Math.abs(number) < 0.1 ? Math.max(2, sourceDecimals) : 2;
  const factor = 10 ** decimals;
  return `${(Math.round((number + Number.EPSILON) * factor) / factor).toFixed(decimals)}%`;
}
