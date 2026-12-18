import { Component, afterNextRender, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataService } from '../data.service';
import { LeaderboardEntry } from '../shared/leaderboard';

@Component({
  selector: 'app-leaderboard',
  imports: [RouterLink],
  templateUrl: './leaderboard.html'
})
export class Leaderboard {
  private dataService = inject(DataService);

  protected readonly state = signal<'loading' | 'ready' | 'empty' | 'error'>('loading');
  protected readonly entries = signal<LeaderboardEntry[]>([]);

  constructor() {
    // Data exists only in the browser: the prerendered page keeps the loading state.
    afterNextRender(() => this.load());
  }

  protected async load() {
    this.state.set('loading');
    try {
      const entries = await this.dataService.getLeaderboard();
      this.entries.set(entries);
      this.state.set(entries.length ? 'ready' : 'empty');
    } catch (e) {
      console.error('leaderboard: unavailable', e);
      this.state.set('error');
    }
  }
}
