import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { splitLibraryPath, type LibraryWorkflow } from '@fasterism/shared/workflow/library';
import { ago, dateAndTime } from './time';
import { EDITOR_ROUTE } from './workflow-file';

/** The workflows edited last, one card each: a click on a card opens that workflow in the editor. */
@Component({
  selector: 'app-recent-workflows',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  styleUrl: './recent-workflows.scss',
  template: `
    @for (workflow of workflows(); track workflow.path) {
      <a class="card" [routerLink]="editor" [queryParams]="{ path: workflow.path }">
        @if (pictures()[workflow.path]; as picture) {
          <img [src]="picture" alt="" loading="lazy" />
        }
        <span class="name">{{ workflow.name }}</span>
        <span class="folder">{{ folderOf(workflow.path) }}</span>
        <span class="when" [title]="dateAndTime(workflow.modified)">{{ ago(workflow.modified, now()) }}</span>
      </a>
    }
  `,
  host: { class: 'cards' },
})
export class RecentWorkflows {
  /** The workflows to show, the one edited last first. */
  readonly workflows = input.required<readonly LibraryWorkflow[]>();
  /** Where the picture that stands for a workflow is to be had, by the workflow's path, for those that have one. */
  readonly pictures = input<Readonly<Record<string, string>>>({});
  /** The time it is, which "3 minutes ago" is counted from. */
  readonly now = input.required<number>();

  protected readonly editor = EDITOR_ROUTE;
  protected readonly ago = ago;
  protected readonly dateAndTime = dateAndTime;

  /** The folder a workflow is in; nothing for the top. */
  protected folderOf(path: string): string {
    return splitLibraryPath(path).parent.replaceAll('/', ' › ');
  }
}
