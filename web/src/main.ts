import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { appConfig } from './app/app.config';
import { keepWheelForScrolling } from './app/wheel';

keepWheelForScrolling();
bootstrapApplication(App, appConfig).catch((err) => console.error(err));
