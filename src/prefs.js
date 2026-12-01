import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import { ExtensionPreferences, gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { buildControlsGroup, buildCoverGroup, buildVisualizerGroup } from './prefs/appearanceGroups.js';
import { buildGeneralGroup } from './prefs/generalGroups.js';
import { buildResetGroup, buildSizeGroup } from './prefs/layoutGroups.js';

export default class DynamicIslandPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(680, 760);

        let currentPage = null;
        let pageSignalIds = [];
        let rebuildIdleId = 0;

        const clearPageSignals = () => {
            for (const id of pageSignalIds)
                settings.disconnect(id);
            pageSignalIds = [];
        };

        const scheduleRebuild = () => {
            if (rebuildIdleId)
                return;
            rebuildIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                rebuildIdleId = 0;
                render();
                return GLib.SOURCE_REMOVE;
            });
        };

        const render = () => {
            clearPageSignals();
            if (currentPage)
                window.remove(currentPage);
            currentPage = this._buildPage(window, settings, pageSignalIds, scheduleRebuild);
            window.add(currentPage);
        };

        render();

        window.connect('close-request', () => {
            if (rebuildIdleId) {
                GLib.source_remove(rebuildIdleId);
                rebuildIdleId = 0;
            }
            clearPageSignals();
            return false;
        });
    }

    _buildPage(window, settings, pageSignalIds, scheduleRebuild) {
        const page = new Adw.PreferencesPage();
        page.add(buildGeneralGroup(settings));
        page.add(buildSizeGroup(settings));
        page.add(buildCoverGroup(settings));
        page.add(buildVisualizerGroup(settings, pageSignalIds));
        page.add(buildControlsGroup(settings));
        page.add(buildResetGroup(window, settings, scheduleRebuild));
        return page;
    }
}
