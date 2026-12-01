import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { createComboRow } from './widgets.js';

const POSITION_KEYS = [
    'top-center', 'top-left', 'top-right',
    'bottom-center', 'bottom-left', 'bottom-right',
    'panel-left', 'panel-center-left',
    'panel-center-right', 'panel-right',
    'panel-notch',
];

const EXPAND_ON_KEYS = ['hover', 'click', 'both'];

export function buildPositionGroup(settings, pageSignalIds) {
    const group = new Adw.PreferencesGroup({ title: _('Position') });

    const positions = POSITION_KEYS.map(key => [key, {
        'top-center': _('Top center'),
        'top-left': _('Top left'),
        'top-right': _('Top right'),
        'bottom-center': _('Bottom center'),
        'bottom-left': _('Bottom left'),
        'bottom-right': _('Bottom right'),
        'panel-left': _('Top bar, left (after Activities)'),
        'panel-center-left': _('Top bar, left of clock'),
        'panel-center-right': _('Top bar, right of clock'),
        'panel-right': _('Top bar, right (before system menu)'),
        'panel-notch': _('Top bar, around the clock (like the iPhone notch)'),
    }[key]]);
    const position = createComboRow({
        title: _('Location'),
        choices: positions,
        selectedKey: settings.get_string('position'),
        onChange: code => settings.set_string('position', code),
    });

    const margin = new Adw.SpinRow({
        title: _('Distance from edge'),
        subtitle: _('Pixels, not used in the top bar'),
        use_markup: false,
        adjustment: new Gtk.Adjustment({ lower: 0, upper: 300, step_increment: 1, page_increment: 10 }),
    });
    settings.bind('margin', margin, 'value', Gio.SettingsBindFlags.DEFAULT);

    const width = new Adw.SpinRow({
        title: _('Width'),
        subtitle: _('Minimum width in pixels, 0 fits the content, below 0 makes the resting island tighter'),
        use_markup: false,
        adjustment: new Gtk.Adjustment({ lower: -10, upper: 800, step_increment: 1, page_increment: 10 }),
    });
    settings.bind('width', width, 'value', Gio.SettingsBindFlags.DEFAULT);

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

    group.add(position);
    group.add(margin);
    group.add(width);
    group.add(textWidth);
    group.add(expandOn);

    const dodgeDuration = new Adw.SpinRow({
        title: _('Dodge return delay (seconds)'),
        subtitle: _('Drag the island aside anytime; it silently slides back after this delay (click once to return immediately)'),
        use_markup: false,
        adjustment: new Gtk.Adjustment({ lower: 1, upper: 60, step_increment: 1, page_increment: 5 }),
    });
    settings.bind('dodge-duration', dodgeDuration, 'value', Gio.SettingsBindFlags.DEFAULT);
    group.add(dodgeDuration);

    const customPosRow = new Adw.ActionRow({
        title: _('Custom permanent position'),
        use_markup: false,
    });
    const setPosBtn = new Gtk.Button({
        valign: Gtk.Align.CENTER,
    });
    setPosBtn.connect('clicked', () => {
        settings.set_boolean('positioning-active', !settings.get_boolean('positioning-active'));
    });
    const resetPosBtn = new Gtk.Button({
        label: _('Reset Position'),
        valign: Gtk.Align.CENTER,
    });
    resetPosBtn.connect('clicked', () => {
        settings.set_boolean('positioning-active', false);
        settings.reset('pin-active');
        settings.reset('pin-offset-x');
        settings.reset('pin-offset-y');
    });
    customPosRow.add_suffix(setPosBtn);
    customPosRow.add_suffix(resetPosBtn);
    group.add(customPosRow);

    const syncPositioningRow = () => {
        const picking = settings.get_boolean('positioning-active');
        const pinned = settings.get_boolean('pin-active');
        customPosRow.subtitle = _(picking ? 'Drag the highlighted island on screen to your desired spot and release'
            : pinned ? 'Custom position saved (temporary dodge returns here)'
                : 'Using default position');
        setPosBtn.label = _(picking ? 'Cancel' : 'Set Position on Screen');
        if (picking) {
            setPosBtn.remove_css_class('suggested-action');
            setPosBtn.add_css_class('destructive-action');
        } else {
            setPosBtn.remove_css_class('destructive-action');
            setPosBtn.add_css_class('suggested-action');
        }
        resetPosBtn.sensitive = pinned;
    };
    syncPositioningRow();
    pageSignalIds.push(
        settings.connect('changed::positioning-active', syncPositioningRow),
        settings.connect('changed::pin-active', syncPositioningRow)
    );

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
