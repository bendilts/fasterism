import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { isFinished } from '@fasterism/shared/generation';
import { GenerationCard } from './generation-card';
import { Generations } from './generations';

/**
 * The execution history: every generation request, the newest on top, each as a card of its own. It shows what
 * the server remembers (see Generations), so it is the same after the page is reloaded.
 */
@Component({
  selector: 'app-execution-history',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GenerationCard],
  styleUrl: './history-panel.scss',
  templateUrl: './history-panel.html',
})
export class ExecutionHistory {
  protected readonly generations = inject(Generations);
  /** Clear forgets the finished generations: with none there is nothing to clear. */
  protected readonly clearable = computed(() => this.generations.generations().some(isFinished));
}
