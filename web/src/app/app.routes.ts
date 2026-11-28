import { inject } from '@angular/core';
import { Router, Routes, type CanActivateFn, type CanDeactivateFn, type ResolveFn } from '@angular/router';
import { EDITOR_ROUTE, WorkflowFile } from './files/workflow-file';
import { WorkflowSelector } from './files/workflow-selector';
import { setupDone, setupNeeded } from './setup/setup-state';

/** The editor edits a workflow of the library: without one named, there is the page to choose one on. */
const needsWorkflow: CanActivateFn = (route) => (route.queryParamMap.get('path') ? true : inject(Router).parseUrl('/'));

/**
 * Nothing unsaved is left behind: before the editor shows another workflow (this guard runs again when only
 * the query changes), what the one it has still has to save is sent, and the user asked if that fails.
 */
export const savedBeforeOpening: CanActivateFn = (route) => {
  const path = route.queryParamMap.get('path');
  return path === null || inject(WorkflowFile).mayOpen(path);
};

/** The same before the editor is left for another page. */
export const savedBeforeLeaving: CanDeactivateFn<unknown> = () => inject(WorkflowFile).mayLeave();

const APP = 'Fasterism';

/** The tab is called what the workflow is: the last name of its library path. */
const workflowTitle: ResolveFn<string> = (route) => {
  const name = (route.queryParamMap.get('path') ?? '').split('/').at(-1);
  return name ? `${name} · ${APP}` : APP;
};

export const routes: Routes = [
  // (a route with no title would keep the one of the page before it)
  { path: '', pathMatch: 'full', title: APP, canActivate: [setupDone], component: WorkflowSelector },
  {
    // the workflow is named by the query parameter `path`, which is the editor's input of that name
    path: EDITOR_ROUTE.slice(1),
    canActivate: [setupDone, needsWorkflow, savedBeforeOpening],
    canDeactivate: [savedBeforeLeaving],
    title: workflowTitle,
    runGuardsAndResolvers: 'paramsOrQueryParamsChange',
    loadComponent: () => import('./workflow/editor').then((m) => m.EditorPage),
  },
  {
    path: 'settings',
    title: `Settings · ${APP}`,
    canActivate: [setupDone],
    loadComponent: () => import('./settings/settings').then((m) => m.SettingsPage),
  },
  {
    // until the app is set up, the only page there is (setup-state.ts)
    path: 'setup',
    title: `Set up · ${APP}`,
    canActivate: [setupNeeded],
    loadComponent: () => import('./setup/setup-wizard').then((m) => m.SetupWizard),
  },
  // (an address that is no page: the start page, or the wizard while it is needed)
  { path: '**', redirectTo: '' },
];
