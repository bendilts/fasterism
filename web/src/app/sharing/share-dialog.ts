import { Component, inject } from '@angular/core';
import { SHARED_WORKFLOW_EXTENSION } from '@fasterism/shared/sharing';
import { Modal } from '../modal/modal';
import { WorkflowSharing } from './workflow-sharing';

/** A number of bytes as a person reads it (powers of ten). */
export function fileSize(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} kB`;
}

/**
 * The dialogs of the menu's "Share this workflow" and "Import a shared workflow" (WorkflowSharing): what the
 * file of the workflow would hold, with its download, and the choice of a file to import.
 */
@Component({
  selector: 'app-share-dialog',
  imports: [Modal],
  styleUrl: './share-dialog.scss',
  template: `
    @if (sharing.sharing(); as shared) {
      <app-modal label="Share this workflow" (dismissed)="sharing.sharing.set(undefined)">
        <div class="dialog">
          <h2>Share “{{ shared.title }}”</h2>
          @if (shared.plan; as plan) {
            <p>
              One file with the workflow and the {{ plan.files.length === 1 ? 'image' : plan.files.length + ' images' }} its processing
              starts from, without the frames those were made of. Whoever imports it sees every step and setting, and can change and
              generate everything after the masters.
            </p>
            <ul class="files">
              @for (file of plan.files; track $index) {
                <li>
                  <span class="from" [title]="file.from + ': ' + file.name">{{ file.from }}</span>
                  <span class="size">{{ size(file.size) }}</span>
                </li>
              } @empty {
                <li class="none">No images go with it: nothing after a Stack or a Files step reads one.</li>
              }
            </ul>
            <p class="hint">
              {{ plan.kept }} of its {{ plan.steps }} steps are shared as they were run here, with their pictures and what they measured,
              and cannot be changed or run where it is imported. Their settings go along as they are, the folders of your frames among them.
            </p>
            <div class="buttons">
              <button type="button" (click)="sharing.sharing.set(undefined)">Close</button>
              <a
                class="primary"
                [href]="sharing.downloadUrl(shared)"
                [attr.download]="plan.fileName"
                (click)="sharing.sharing.set(undefined)"
              >
                Download ({{ size(plan.bytes) }})
              </a>
            </div>
          } @else if (shared.problem; as problem) {
            <p class="error" role="alert">{{ problem }}</p>
            <div class="buttons">
              <button type="button" class="primary" autofocus (click)="sharing.sharing.set(undefined)">OK</button>
            </div>
          } @else {
            <p class="hint">Looking at what goes with it…</p>
          }
        </div>
      </app-modal>
    } @else if (sharing.importing(); as importing) {
      <app-modal label="Import a shared workflow" (dismissed)="sharing.importing.set(undefined)">
        <div class="dialog">
          <h2>Import a shared workflow</h2>
          @if (importing.file; as name) {
            <p class="hint">Importing “{{ name }}”…</p>
          } @else {
            <p>
              Choose a <code>{{ extension }}</code> file that somebody shared. Its workflow is added to yours, with the images its
              processing starts from.
            </p>
            @if (importing.problem; as problem) {
              <p class="error" role="alert">{{ problem }}</p>
            }
            <input #chosen type="file" hidden [accept]="extension" (change)="take(chosen)" />
            <div class="buttons">
              <button type="button" (click)="sharing.importing.set(undefined)">Cancel</button>
              <button type="button" class="primary" autofocus (click)="chosen.click()">Choose a file…</button>
            </div>
          }
        </div>
      </app-modal>
    }
  `,
})
export class ShareDialog {
  protected readonly sharing = inject(WorkflowSharing);
  protected readonly extension = SHARED_WORKFLOW_EXTENSION;
  protected readonly size = fileSize;

  protected take(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) void this.sharing.import(file);
  }
}
