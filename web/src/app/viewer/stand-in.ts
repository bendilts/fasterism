// What stands in for the app's server in the viewer of a shared workflow (docs/sharing.md, "The viewer").
//
// The editor asks its server for everything: the workflow, how each step's last attempt ended, the pictures.
// Here there is none: the workflow's files are beside the page (`workflow.json`, `runs.json` and the pictures,
// as a shared workflow has them: server/src/sharing.ts), and the few questions that have an answer in those
// are answered from them. Every other request to `/api/` is answered "not found" without leaving the page, so
// nothing of the editor has to know that it is the viewer: it shows what it would show of a workflow whose
// server knows no more.
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import { importedRecord } from '@fasterism/shared/execution/sharing';
import { isStepStatusRequest, picturesFrom, type GenerationList, type StepRecord, type StepStatusList } from '@fasterism/shared/generation';
import { defaultSettings } from '@fasterism/shared/settings';
import { WRITE_UP } from '@fasterism/shared/tool/custom';
import { isShareRuns, type ShareRuns } from '@fasterism/shared/sharing';
import { parseWorkflow } from '@fasterism/shared/workflow/file';
import { isNodeId, type NodeId } from '@fasterism/shared/workflow/ids';
import type { OpenedWorkflow } from '@fasterism/shared/workflow/library';
import type { Workflow } from '@fasterism/shared/workflow/workflow';

/** What stands for "what the step gave" of the one step whose file is beside the workflow (its Write-up): the id of no cache entry. */
const KEPT_OUTPUTS = 'shared';

/**
 * Where "back" leads when the viewer is shown on its own, as the page's address says (`?back=`): a path on the
 * same site (the page the workflow was opened from), or nowhere.
 */
export function backPath(location: Pick<Location, 'search'>): string | undefined {
  const given = new URLSearchParams(location.search).get('back') ?? '';
  return /^\/[A-Za-z0-9/_.-]*$/.test(given) && !given.includes('//') && !given.includes('..') ? given : undefined;
}

/**
 * The composite step the viewer is to show the inside of, and nothing around it, as the page's address says
 * (`?inside=`: the ids of the composites it is inside of, then its own, joined with "/"): a composite of
 * the workflow, shown as it was used there. Undefined: the workflow whole.
 */
export function insidePath(location: Pick<Location, 'search'>): NodeId[] | undefined {
  const ids = (new URLSearchParams(location.search).get('inside') ?? '').split('/');
  return ids.every(isNodeId) ? ids : undefined;
}

/** What the workflow is called as the editor asks for it: there is one, whatever it is called. */
export const VIEWED_PATH = 'Shared workflow';

/**
 * Where the workflow's files are, as the page's address says (`?files=`): a path on the site the viewer is on,
 * ending in "/". Anything else (another site's address, which would put another site's content on this one) is
 * no place at all.
 */
export function filesBase(location: Pick<Location, 'search' | 'origin'>): string | undefined {
  const given = new URLSearchParams(location.search).get('files') ?? '';
  if (!/^\/[A-Za-z0-9/_.-]*\/$/.test(given) || given.includes('//') || given.includes('..')) return undefined;
  return given;
}

const answer = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const NOT_HERE = (): Response => answer({ error: 'There is no server behind this view of the workflow.' }, 404);

/** The picture's id in an address the editor made for it or for what is kept beside it (`picturesFrom` below, `/api/pictures/<id>/…`). */
const PICTURE = /(?:^|\/)([0-9a-f]{64})(?:\.large)?(?:\.jpg)?\/([a-z]+)$/;

/** An event stream that opens and stays silent: all of an EventSource that the editor uses. */
class QuietEvents {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readyState = QuietEvents.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((message: MessageEvent<string>) => void) | null = null;

  constructor() {
    // (once whoever made it has said what is to hear of it)
    setTimeout(() => {
      if (this.readyState === QuietEvents.CLOSED) return;
      this.readyState = QuietEvents.OPEN;
      this.onopen?.();
    });
  }

  close(): void {
    this.readyState = QuietEvents.CLOSED;
  }
}

/**
 * Puts the stand-in in the server's place: the pictures come from `base`, and `fetch` answers what the editor
 * asks of `/api/` from the files there. With no `base` every question is answered "not found", and the editor
 * says that the workflow could not be opened.
 */
export function standIn(base: string | undefined, real: typeof fetch = globalThis.fetch.bind(globalThis)): void {
  picturesFrom({ small: (id) => `${base ?? '/'}${id}.jpg`, large: (id) => `${base ?? '/'}${id}.large.jpg` });
  // The generations are followed over a connection that stays open, and the editor asks how the steps' last
  // attempts ended only while it is connected (a server that is away has no answer). So there is a connection
  // here: one that opens, and on which nothing is ever said, as there are no generations.
  Object.defineProperty(globalThis, 'EventSource', { value: QuietEvents, configurable: true });

  let opened: Promise<{ workflow: Workflow; records: Map<string, StepRecord> }> | undefined;
  const open = (): Promise<{ workflow: Workflow; records: Map<string, StepRecord> }> =>
    (opened ??= (async () => {
      if (base === undefined) throw new Error('no workflow was named');
      const [document, ran] = await Promise.all([real(`${base}workflow.json`), real(`${base}runs.json`)]);
      if (!document.ok) throw new Error(`the workflow could not be fetched (${document.status})`);
      const workflow = parseWorkflow(await document.text());
      const said: unknown = ran.ok ? await ran.json().catch(() => ({})) : {};
      const runs: ShareRuns = isShareRuns(said) ? said : {};
      // how each step's run ended is asked by fingerprint: what the steps after the masters gave, by theirs
      const records = new Map<string, StepRecord>();
      const steps = flatten(workflow);
      for (const [id, print] of fingerprints(steps)) {
        if (!Object.hasOwn(runs, id) || !runs[id]) continue;
        const record = importedRecord(runs[id]);
        // (what a Write-up step gave is a file beside the workflow, `writeup.json`: the step reads its text from it)
        records.set(
          print,
          steps.get(id)?.tool.id === WRITE_UP.id && record.status !== 'skipped' ? { ...record, outputs: KEPT_OUTPUTS } : record,
        );
      }
      return { workflow, records };
    })());

  const served = async (path: string, init: RequestInit | undefined): Promise<Response> => {
    if (path === '/api/workflows/file') {
      try {
        const { workflow } = await open();
        const reply: OpenedWorkflow = { path: VIEWED_PATH, workflow: { ...workflow, title: workflow.title }, revision: 1 };
        return answer(reply);
      } catch (err) {
        return answer({ error: `This workflow cannot be shown: ${err instanceof Error ? err.message : String(err)}` }, 422);
      }
    }
    if (path === '/api/steps/statuses') {
      let asked: unknown;
      try {
        asked = JSON.parse(typeof init?.body === 'string' ? init.body : '');
      } catch {
        asked = undefined;
      }
      const { records } = await open().catch(() => ({ records: new Map<string, StepRecord>() }));
      const statuses: StepStatusList['statuses'] = {};
      for (const print of isStepStatusRequest(asked) ? asked.fingerprints : []) {
        const record = records.get(print);
        if (record) statuses[print] = record;
      }
      return answer({ statuses } satisfies StepStatusList);
    }
    if (path === `/api/outputs/${KEPT_OUTPUTS}/${WRITE_UP.outputs[0].id}`) {
      return base === undefined ? NOT_HERE() : real(`${base}writeup.json`);
    }
    if (path === '/api/settings') return answer(defaultSettings());
    if (path === '/api/generations') return answer({ now: Date.now(), generations: [] } satisfies GenerationList);
    return NOT_HERE();
  };

  globalThis.fetch = (input, init) => {
    const address = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(address, location.href);
    if (url.origin === location.origin) {
      if (url.pathname.startsWith('/api/')) return served(url.pathname, init);
      // what is kept beside a picture: its size is a file there too, and nothing else of it is
      const beside = PICTURE.exec(url.pathname);
      if (beside) return beside[2] === 'size' && base !== undefined ? real(`${base}${beside[1]}.size.json`) : Promise.resolve(NOT_HERE());
    }
    return real(input, init);
  };
}
