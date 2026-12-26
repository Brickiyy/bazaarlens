const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

function title(s: string): string {
  return s
    .toLowerCase()
    .split(/[_:]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Display name for bazaar IDs the items API doesn't know (about half of them:
 * enchantments, shards, essences...). Best effort, not an official name.
 */
export function prettifyId(id: string): string {
  if (id.startsWith('ENCHANTMENT_')) {
    let s = id.slice('ENCHANTMENT_'.length);
    let suffix = '';
    const m = s.match(/_(\d+)$/);
    if (m) {
      s = s.slice(0, -m[0].length);
      suffix = ' ' + (ROMAN[Number(m[1])] ?? m[1]);
    }
    return title(s) + suffix;
  }
  if (id.startsWith('SHARD_')) return title(id.slice(6)) + ' Shard';
  if (id.startsWith('ESSENCE_')) return title(id.slice(8)) + ' Essence';
  return title(id);
}
