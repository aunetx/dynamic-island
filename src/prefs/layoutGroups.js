import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { createComboRow } from './widgets.js';

const EXPAND_ON_KEYS = ['hover', 'click'];

export function buildSizeGroup(settings) {
    const group = new Adw.PreferencesGroup({ title: _('Size') });

    const restHeight = new Adw.SpinRow({
        title: _('Rest height'),
        subtitle: _('Height of the resting pill in pixels, 0 follows the top bar height'),
        use_markup: false,
        adjustment: new Gtk.Adjustment({ lower: 0, upper: 64, step_increment: 1, page_increment: 8 }),
    });
    settings.bind('rest-height', restHeight, 'value', Gio.SettingsBindFlags.DEFAULT);

    const restWidth = new Adw.SpinRow({
        title: _('Rest width'),
        subtitle: _('Minimum width of the resting pill in pixels, 0 fits the content'),
        use_markup: false,
        adjustment: new Gtk.Adjustment({ lower: 0, upper: 800, step_increment: 1, page_increment: 50 }),
    });
    settings.bind('rest-width', restWidth, 'value', Gio.SettingsBindFlags.DEFAULT);

    const restNotch = new Adw.SwitchRow({
        title: _('Notch-like rest'),
        subtitle: _('Hang the resting pill flush from the top edge of the screen'),
        use_markup: false,
    });
    settings.bind('rest-notch', restNotch, 'active', Gio.SettingsBindFlags.DEFAULT);

    const clockMargin = new Adw.SpinRow({
        title: _('Clock margin'),
        subtitle: _('Extra pixels between the clock and the resting pill on each side, negative tightens it'),
        use_markup: false,
        adjustment: new Gtk.Adjustment({ lower: -32, upper: 64, step_increment: 1, page_increment: 8 }),
    });
    settings.bind('clock-margin', clockMargin, 'value', Gio.SettingsBindFlags.DEFAULT);

    const textWidth = new Adw.SpinRow({
        title: _('Max text width'),
        subtitle: _('Longer titles are cut with an ellipsis, lower makes the island narrower'),
        use_markup: false,
        adjustment: new Gtk.Adjustment({ lower: 40, upper: 600, step_increment: 10, page_increment: 50 }),
    });
    settings.bind('text-width', textWidth, 'value', Gio.SettingsBindFlags.DEFAULT);

    const expandOptions = EXPAND_ON_KEYS.map(key => [key, {
        hover: _('Hover'),
        click: _('Click'),
        both: _('Hover or click'),
    }[key]]);
    const expandOn = createComboRow({
        title: _('Open details on'),
        subtitle: _('With click, a second click opens the player'),
        choices: expandOptions,
        selectedKey: settings.get_string('expand-on'),
        onChange: code => settings.set_string('expand-on', code),
    });

    group.add(restHeight);
    group.add(restWidth);
    group.add(restNotch);
    group.add(clockMargin);
    group.add(textWidth);
    group.add(expandOn);

    return group;
}

export function buildResetGroup(window, settings, scheduleRebuild) {
    const resetGroup = new Adw.PreferencesGroup();
    const resetRow = new Adw.ActionRow({
        title: _('Reset to defaults'),
        subtitle: _('Restore all settings to their original default values'),
        use_markup: false,
    });
    const resetAllButton = new Gtk.Button({
        label: _('Reset'),
        valign: Gtk.Align.CENTER,
        css_classes: ['destructive-action'],
    });
    resetAllButton.connect('clicked', () => {
        const dialog = new Adw.AlertDialog({
            heading: _('Reset all settings?'),
            body: _('All Dynamic Island preferences will be restored to their default values.'),
        });
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('reset', _('Reset'));
        dialog.set_response_appearance('reset', Adw.ResponseAppearance.DESTRUCTIVE);
        dialog.set_default_response('cancel');
        dialog.set_close_response('cancel');
        dialog.connect('response', (_dlg, response) => {
            if (response !== 'reset')
                return;
            for (const key of settings.settings_schema.list_keys())
                settings.reset(key);
            scheduleRebuild();
        });
        dialog.present(window);
    });
    resetRow.add_suffix(resetAllButton);
    resetRow.activatable_widget = resetAllButton;
    resetGroup.add(resetRow);
    return resetGroup;
}
