import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { REMOVE_STYLES_ON_COMPONENT_DESTROY } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { routes } from './app.routes';
import { CLAUDE_CONNECTION } from './claude/claude-panel';
import { LIVE_CONNECTION } from './files/live-socket';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    // What is seen going after its component is gone (a closed dialog, a removed step: docs/editor.md, "Motion")
    // is that component's element, which must look as it did: the styles of a component stay when the last of
    // its kind goes.
    { provide: REMOVE_STYLES_ON_COMPONENT_DESTROY, useValue: false },
    { provide: LIVE_CONNECTION, useValue: (url: string) => new WebSocket(url) },
    { provide: CLAUDE_CONNECTION, useValue: (url: string) => new WebSocket(url) },
  ],
};
