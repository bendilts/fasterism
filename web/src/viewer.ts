// The viewer of a shared workflow (docs/sharing.md, "The viewer"): the editor itself, with a document that
// takes no change and no server behind it. It is built apart from the app (`npm run build:viewer -w web`) into
// static files that any web server can hand out, and shown in a frame of a page that says where the workflow's
// files are: `index.html?files=<a path on the same site>`.
import { provideBrowserGlobalErrorListeners } from '@angular/core';
import { bootstrapApplication, REMOVE_STYLES_ON_COMPONENT_DESTROY } from '@angular/platform-browser';
import { provideRouter, withDisabledInitialNavigation } from '@angular/router';
import { schemeOf, standIn, filesBase, stepPath } from './app/viewer/stand-in';
import { ViewerApp } from './app/viewer/viewer-app';
import { keepWheelForScrolling } from './app/wheel';

keepWheelForScrolling();
const scheme = schemeOf(location);
if (scheme) document.documentElement.style.colorScheme = scheme;
standIn(filesBase(location), undefined, stepPath(location));
bootstrapApplication(ViewerApp, {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // (the editor has links of the app's pages in it; none leads anywhere here)
    provideRouter([], withDisabledInitialNavigation()),
    { provide: REMOVE_STYLES_ON_COMPONENT_DESTROY, useValue: false },
  ],
}).catch((err) => console.error(err));
