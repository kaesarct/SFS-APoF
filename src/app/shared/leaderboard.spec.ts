import { buildLeaderboard, cleanUsername, findMatchingUsernameIds, usernameKey, validateMergeUsernames } from './leaderboard';

describe('leaderboard', () => {
  it('groups spellings that differ only in case and spacing', () => {
    expect(usernameKey('  Mattia   Grasso ')).toBe('mattia grasso');
    expect(usernameKey('MATTIA GRASSO')).toBe('mattia grasso');
    expect(buildLeaderboard(['Mattia Grasso', 'mattia grasso ', 'MATTIA GRASSO', 'Mattia Grasso'])).toEqual([
      { rank: 1, username: 'Mattia Grasso', count: 4 }
    ]);
  });

  it('counts every reading, so 11 readings give 11', () => {
    expect(buildLeaderboard(Array(11).fill('Anna'))).toEqual([{ rank: 1, username: 'Anna', count: 11 }]);
  });

  it('shows the most used spelling', () => {
    const [row] = buildLeaderboard(['mario rossi', 'Mario Rossi', 'Mario Rossi', ' MARIO ROSSI']);
    expect(row.username).toBe('Mario Rossi');
    expect(row.count).toBe(4);
  });

  it('orders by count, descending, with shared ranks for ties', () => {
    const rows = buildLeaderboard(['b', 'b', 'a', 'a', 'c', 'd', 'd', 'd']);
    expect(rows.map(r => [r.rank, r.username, r.count])).toEqual([
      [1, 'd', 3],
      [2, 'a', 2],
      [2, 'b', 2],
      [4, 'c', 1]
    ]);
  });

  it('skips empty names and the Human Safari source, but keeps default names', () => {
    const rows = buildLeaderboard(['', '   ', null, undefined, 42, 'Human Safari', 'human  safari', 'User', 'Community']);
    expect(rows.map(r => r.username)).toEqual(['Community', 'User']);
  });

  it('removes invisible characters and caps the length', () => {
    expect(cleanUsername('Ma\u202Erio\u200B\n Rossi')).toBe('Mario Rossi');
    expect(cleanUsername('x'.repeat(80))).toHaveLength(60);
    expect(cleanUsername('<script>alert(1)</script>')).toBe('<script>alert(1)</script>');
  });

  it('returns an empty board when nobody signed a reading', () => {
    expect(buildLeaderboard([])).toEqual([]);
  });

  it('finds all record ids matching a source username regardless of case and spacing', () => {
    const ids = findMatchingUsernameIds([
      { id: '1', nome_utente: 'Mario Rossi' },
      { id: '2', nome_utente: '  mario  rossi ' },
      { id: '3', nome_utente: 'Luigi' },
      { id: undefined, nome_utente: 'MARIO ROSSI' }
    ], 'mario rossi');
    expect(ids).toEqual(['1', '2']);
  });

  it('validates merge requests and rejects empty or identical names', () => {
    expect(validateMergeUsernames('', 'Mario')).toEqual({ error: 'Seleziona entrambi i nomi da unire.' });
    expect(validateMergeUsernames('Mario', '  mario ')).toEqual({ error: 'I due nomi selezionati coincidono già.' });
    expect(validateMergeUsernames('  @mario ', 'Mario  Rossi')).toEqual({
      sourceKey: '@mario',
      targetName: 'Mario Rossi'
    });
  });
});
