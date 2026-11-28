import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { groupSaves, sourceName, type SaveInfo, type SaveSource } from '@fasterism/shared/workflow/library';
import { dateAndTime, dayOf, timeOf } from './time';
import { WorkflowFile } from './workflow-file';

/** The logo of an assistant: the file, and for one that is a plain shape to be given a colour, the colour. */
export interface AgentLogo {
  readonly file: string;
  /** A CSS colour to draw the shape in (`currentColor`: that of the text around it). Without one the file is shown as it is. */
  readonly tint?: string;
}

/**
 * The assistants whose own logo is shown next to their saves, by the `agent` of a save's source
 * (web/public/agents, which says where each file is from). Any other assistant gets the generic icon.
 */
export const AGENT_LOGOS: Readonly<Record<string, AgentLogo>> = {
  claude: { file: 'agents/claude.svg' },
  // (OpenAI's mark is black or white: the colour of the text, in either theme)
  gpt: { file: 'agents/gpt.svg', tint: 'currentColor' },
  gemini: { file: 'agents/gemini.svg', tint: '#8e75b2' },
};

/** One entry of the history: the saves of one sitting. */
interface Group {
  /** The version of its first save, which never changes. */
  readonly key: number;
  /** The day it belongs to, when that is another day than the entry above it. */
  readonly day: string | undefined;
  /** From when to when. */
  readonly when: string;
  /** Its saves, the newest first. */
  readonly saves: readonly SaveInfo[];
  /** The save that is the workflow as this entry left it. */
  readonly last: SaveInfo;
  /** What was changed, each kind of change once. */
  readonly labels: string;
  /** Whether the save on the canvas is one of its saves. */
  readonly viewed: boolean;
  /** Who made its saves, when it was not the user in the editor: all the saves of an entry are by one hand. */
  readonly source: SaveSource | undefined;
}

/**
 * The save history of the workflow in the editor (see WorkflowFile): the newest on top, the saves of one
 * sitting as one entry (shared `groupSaves`: until a pause of two minutes, or twenty saves, or a save by
 * another hand), which opens to show each save in it. What an AI assistant saved is marked as such, with which
 * one where the save says. A click on an entry, or on a save, puts the workflow as it was then on the canvas, to
 * be looked at; "Current version" brings the workflow itself back.
 */
@Component({
  selector: 'app-workflow-history',
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './workflow-history.scss',
  templateUrl: './workflow-history.html',
})
export class WorkflowHistory {
  protected readonly file = inject(WorkflowFile);
  /** The entries shown with their saves, by key. */
  protected readonly expanded = signal<ReadonlySet<number>>(new Set());

  protected readonly groups = computed((): Group[] => {
    const viewing = this.file.viewing()?.version;
    const now = Date.now();
    let above: string | undefined;
    return groupSaves(this.file.saves() ?? [])
      .reverse()
      .flatMap((saves): Group[] => {
        const first = saves[0];
        const last = saves.at(-1);
        if (!first || !last) return [];
        const day = dayOf(last.time, now);
        const from = timeOf(first.time);
        const to = timeOf(last.time);
        const group: Group = {
          key: first.version,
          day: day === above ? undefined : day,
          when: from === to ? to : `${from} – ${to}`,
          saves: [...saves].reverse(),
          last,
          labels: [...new Set(saves.map((save) => save.label))].join(', '),
          viewed: viewing !== undefined && viewing >= first.version && viewing <= last.version,
          source: first.source,
        };
        above = day;
        return [group];
      });
  });

  protected readonly timeOf = timeOf;
  protected readonly dateAndTime = dateAndTime;
  protected readonly sourceName = sourceName;

  /** The logo of the assistant that made a save, if there is one of it. */
  protected logoOf(source: SaveSource): AgentLogo | undefined {
    return source.agent !== undefined && Object.hasOwn(AGENT_LOGOS, source.agent) ? AGENT_LOGOS[source.agent] : undefined;
  }

  protected toggle(key: number): void {
    this.expanded.update((expanded) => {
      const next = new Set(expanded);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }
}
