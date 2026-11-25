import * as appStateModule from './app-state.js';
import * as themeModule from './theme.js';
import * as utilsModule from './utils.js';
import * as auditModule from './audit.js';
import * as notificationsModule from './notifications.js';
import * as transportsModule from './transports.js';
import * as uiActionsModule from './ui-actions.js';
import * as authModule from './auth.js';
import * as profileSettingsModule from './profile-settings.js';
import * as appShellModule from './app-shell.js';
import * as formToolsModule from './form-tools.js';
import * as guidesListModule from './guides-list.js';
import * as historyModule from './history.js';
import * as guideWorkflowsModule from './guide-workflows.js';
import * as guideDetailsModule from './guide-details.js';
import * as dashboardModule from './dashboard.js';
import * as gpsTrackingModule from './gps-tracking.js';
import * as distribucionLocalModule from './distribucion-local.js';
import * as distribucionLocalMonitorModule from './distribucion-local-monitor.js';
import * as manifiestosModule from './manifiestos.js';

const modules = [
    appStateModule,
    themeModule,
    utilsModule,
    auditModule,
    notificationsModule,
    transportsModule,
    uiActionsModule,
    authModule,
    profileSettingsModule,
    appShellModule,
    formToolsModule,
    guidesListModule,
    historyModule,
    guideWorkflowsModule,
    guideDetailsModule,
    dashboardModule,
    gpsTrackingModule,
    distribucionLocalModule,
    distribucionLocalMonitorModule,
    manifiestosModule
];

const publicApi = Object.assign(
    {},
    ...modules.map(module => Object.fromEntries(
        Object.entries(module).filter(([, value]) => typeof value === 'function')
    ))
);

// Mantiene disponibles los manejadores inline que genera el HTML existente.
window.App = publicApi;
Object.assign(window, publicApi);
