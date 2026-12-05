import { Component, inject } from '@angular/core';
import { Modal } from '../modal/modal';
import { CompositeInstaller } from './composite-installer';

/**
 * What the app shows of composites installed by dropping their files (CompositeInstaller): while files are
 * dragged over the window, where to drop them; then whether a file replaces the composite of its name, and
 * last what was installed and how it is used, with a picture of where it is found, and what its author says of
 * when to use it.
 */
@Component({
  selector: 'app-composite-install',
  imports: [Modal],
  styleUrls: ['./save-composite-dialog.scss', './composite-install-dialog.scss'],
  template: `
    @if (installer.over()) {
      <div class="drop-here" aria-hidden="true">
        <p><span data-icon="download" aria-hidden="true"></span> Drop a composite here to install it</p>
      </div>
    }
    @if (installer.report(); as report) {
      @if (report.conflicts[0]; as conflict) {
        <app-modal [label]="'Replace “' + conflict.name + '”?'" (dismissed)="installer.resolve(false)">
          <div class="dialog">
            <h2>Replace “{{ conflict.name }}”?</h2>
            <p>
              A composite of that name is installed already. Replacing it changes no workflow: each has its own copy of the composites it
              uses.
            </p>
            <div class="buttons">
              <button type="button" [disabled]="installer.busy()" (click)="installer.resolve(false)">Keep the one I have</button>
              <button type="button" class="primary danger" [disabled]="installer.busy()" (click)="installer.resolve(true)">Replace</button>
            </div>
          </div>
        </app-modal>
      } @else {
        @let count = report.installed.length;
        @let heading =
          count === 0
            ? 'Nothing was installed'
            : count === 1
              ? 'Installed “' + report.installed[0]?.name + '”'
              : 'Installed ' + count + ' composites';
        <app-modal [label]="heading" (dismissed)="installer.close()">
          <div class="dialog installed">
            <h2>{{ heading }}</h2>
            @if (count > 1) {
              <ul class="names">
                @for (one of report.installed; track one.name) {
                  <li>{{ one.name }}</li>
                }
              </ul>
            }
            @if (count > 0) {
              <p>
                {{ count === 1 ? 'It is a tool of yours now' : 'They are tools of yours now' }}, in every workflow. To use
                {{ count === 1 ? 'it' : 'one' }}, open a workflow and add a step: double-click an empty place on the canvas, and pick it
                under <strong>Your composites</strong>, on top of the list.
              </p>
              <img
                src="help/install-composite.png"
                alt="The list of steps to add, with Your composites on top of it"
                width="600"
                height="400"
              />
              <p>
                A copy of it goes into the workflow. Connect its inputs, set what it shows, and open it to see the steps inside, which are
                yours to change. Your composites are also on the start page, under the workflows, to rename, sort into folders or delete.
              </p>
            }
            @if (count === 1 && report.installed[0]?.guidance; as guidance) {
              <div class="guidance">
                <h3>When to use it</h3>
                <p>{{ guidance }}</p>
              </div>
            }
            @for (problem of report.problems; track problem) {
              <p class="error" role="alert">{{ problem }}</p>
            }
            <div class="buttons">
              <button type="button" class="primary" autofocus (click)="installer.close()">OK</button>
            </div>
          </div>
        </app-modal>
      }
    }
  `,
})
export class CompositeInstallDialog {
  protected readonly installer = inject(CompositeInstaller);
}
