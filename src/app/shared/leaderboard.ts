export interface LeaderboardEntry {
  rank: number;
  username: string;
  count: number;
}

export const USERNAME_MAX_LENGTH = 60;

// Names that identify a source rather than a person who sent readings.
const EXCLUDED_KEYS = new Set(['human safari']);

// Control characters, zero-width and bidirectional overrides: invisible, and usable to spoof another name.
const INVISIBLE_CHARS = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

/** Display form of a username: invisible characters removed, spaces compacted, length capped. */
export function cleanUsername(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(INVISIBLE_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, USERNAME_MAX_LENGTH);
}

/** Grouping key: "Mario Rossi", " mario  rossi " and "MARIO ROSSI" share the same key. */
export function usernameKey(raw: unknown): string {
  return cleanUsername(raw).toLowerCase();
}

/**
 * One row per person, one point per measurement document (the document id is the app's uniqueness criterion).
 * Shows the most used spelling; tied counts share the same rank (1, 1, 3).
 */
export function buildLeaderboard(usernames: unknown[]): LeaderboardEntry[] {
  const groups = new Map<string, Map<string, number>>();
  for (const raw of usernames) {
    const name = cleanUsername(raw);
    const key = name.toLowerCase();
    if (!key || EXCLUDED_KEYS.has(key)) continue;
    const variants = groups.get(key) ?? new Map<string, number>();
    variants.set(name, (variants.get(name) ?? 0) + 1);
    groups.set(key, variants);
  }

  const rows = [...groups.values()].map(variants => {
    const [username] = [...variants.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const count = [...variants.values()].reduce((sum, n) => sum + n, 0);
    return { username, count };
  });
  rows.sort((a, b) => b.count - a.count || a.username.localeCompare(b.username));

  let rank = 0;
  return rows.map((row, i) => {
    if (i === 0 || rows[i - 1].count !== row.count) rank = i + 1;
    return { rank, ...row };
  });
}

/**
 * Returns the IDs of records whose username matches `sourceName` (case/space-insensitive).
 */
export function findMatchingUsernameIds(
  records: { id?: string; nome_utente?: unknown }[],
  sourceName: string
): string[] {
  const key = usernameKey(sourceName);
  if (!key) return [];
  return records
    .filter(r => !!r.id && usernameKey(r.nome_utente) === key)
    .map(r => r.id!);
}

/**
 * Validates a username merge request. Returns normalized `{ sourceKey, targetName }` or an error message.
 */
export function validateMergeUsernames(
  sourceRaw: string,
  targetRaw: string
): { sourceKey: string; targetName: string } | { error: string } {
  const sourceKey = usernameKey(sourceRaw);
  const targetName = cleanUsername(targetRaw);
  const targetKey = targetName.toLowerCase();
  if (!sourceKey || !targetKey) {
    return { error: 'Seleziona entrambi i nomi da unire.' };
  }
  if (sourceKey === targetKey) {
    return { error: 'I due nomi selezionati coincidono già.' };
  }
  return { sourceKey, targetName };
}
