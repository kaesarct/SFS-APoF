import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DataService } from '../data.service';
import { LeaderboardEntry } from '../shared/leaderboard';
import { Leaderboard } from './leaderboard';

async function render(getLeaderboard: () => Promise<LeaderboardEntry[]>): Promise<HTMLElement> {
  await TestBed.configureTestingModule({
    imports: [Leaderboard],
    providers: [provideRouter([]), { provide: DataService, useValue: { getLeaderboard } }]
  }).compileComponents();
  const fixture = TestBed.createComponent(Leaderboard);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('Leaderboard', () => {
  it('shows rank, username and count, with ties sharing the rank', async () => {
    const el = await render(async () => [
      { rank: 1, username: 'Anna', count: 11 },
      { rank: 1, username: 'Bruno', count: 11 },
      { rank: 3, username: 'Carla', count: 2 }
    ]);
    const rows = Array.from(el.querySelectorAll('tbody tr')).map(tr =>
      Array.from(tr.querySelectorAll('td')).map(td => td.textContent?.trim()));
    expect(rows).toEqual([['1', 'Anna', '11'], ['1', 'Bruno', '11'], ['3', 'Carla', '2']]);
  });

  it('renders a username as text, never as markup', async () => {
    const el = await render(async () => [{ rank: 1, username: '<img src=x onerror=alert(1)>', count: 1 }]);
    expect(el.querySelector('tbody img')).toBeNull();
    expect(el.querySelector('tbody td:nth-child(2)')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('shows the empty state', async () => {
    const el = await render(async () => []);
    expect(el.querySelector('table')).toBeNull();
    expect(el.querySelector('a[href="/submit-link"]')).not.toBeNull();
  });

  it('shows the error state with a retry button', async () => {
    const el = await render(() => Promise.reject(new Error('offline')));
    expect(el.querySelector('[role="alert"] button')).not.toBeNull();
  });
});
