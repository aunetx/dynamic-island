import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { createChoiceRow, createComboRow } from './widgets.js';

const SHAPE_KEYS = ['bars', 'spectrum', 'segments', 'solid', 'wave', 'ribbon'];
const ART_SHAPE_KEYS = ['auto', 'circle', 'rounded', 'square'];
const ART_BORDER_KEYS = ['none', 'subtle', 'white', 'accent'];

export function buildCoverGroup(settings) {
    const cover = new Adw.PreferencesGroup({ title: _('Cover art') });

    const artSize = new Adw.SpinRow({
        title: _('Rest cover size'),
        subtitle: _('Cover size in the resting pill, in pixels'),
        use_markup: false,
        adjustment: new Gtk.Adjustment({ lower: 16, upper: 40, step_increment: 1, page_increment: 4 }),
    });
    settings.bind('art-size', artSize, 'value', Gio.SettingsBindFlags.DEFAULT);
    cover.add(artSize);

    const artSizeExpanded = new Adw.SpinRow({
        title: _('Hover cover size'),
        subtitle: _('Cover size in the details view, in pixels'),
        use_markup: false,
        adjustment: new Gtk.Adjustment({ lower: 32, upper: 120, step_increment: 2, page_increment: 8 }),
    });
    settings.bind('art-size-expanded', artSizeExpanded, 'value', Gio.SettingsBindFlags.DEFAULT);
    cover.add(artSizeExpanded);

    cover.add(createChoiceRow(
        settings,
        'art-shape',
        _('Shape'),
        ART_SHAPE_KEYS.map(key => [key, {
            auto: _('Auto (round, rounded when expanded)'),
            circle: _('Circle'),
            rounded: _('Rounded square'),
            square: _('Square'),
        }[key]])
    ));
    cover.add(createChoiceRow(
        settings,
        'art-border',
        _('Frame'),
        ART_BORDER_KEYS.map(key => [key, {
            none: _('None'),
            subtle: _('Subtle'),
            white: _('White'),
            accent: _('Visualizer color'),
        }[key]])
    ));

    const artCompact = new Adw.SwitchRow({
        title: _('Show when resting'),
        subtitle: _('Turn off for a narrower island'),
        use_markup: false,
    });
    settings.bind('art-compact', artCompact, 'active', Gio.SettingsBindFlags.DEFAULT);
    cover.add(artCompact);

    const artSpin = new Adw.SwitchRow({
        title: _('Spin like a vinyl'),
        subtitle: _('Turns while playing, looks best with the circle shape'),
        use_markup: false,
    });
    settings.bind('art-spin', artSpin, 'active', Gio.SettingsBindFlags.DEFAULT);
    cover.add(artSpin);

    return cover;
}

export function buildControlsGroup(settings) {
    const controls = new Adw.PreferencesGroup({ title: _('Controls') });
    const items = [
        ['show-volume-slider', _('Volume slider'), null],
        ['show-seekbar', _('Seekbar'), _('Only shown for tracks with a known length')],
        ['show-shuffle', _('Shuffle button'), _('Only shown when the player supports shuffle')],
        ['show-loop', _('Loop button'), _('Only shown when the player supports loop')],
    ];
    for (const [key, title, subtitle] of items) {
        const props = subtitle ? { title, subtitle, use_markup: false } : { title, use_markup: false };
        const row = new Adw.SwitchRow(props);
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        controls.add(row);
    }
    controls.add(createChoiceRow(
        settings,
        'controls-layout',
        _('Shuffle and loop buttons'),
        [
            ['split', _('Split (one on each side)')],
            ['left', _('Stacked on the left')],
            ['right', _('Stacked on the right')],
        ]
    ));
    return controls;
}

export function buildVisualizerGroup(settings, pageSignalIds) {
    const visualizer = new Adw.PreferencesGroup({ title: _('Music visualizer') });

    const shapes = SHAPE_KEYS.map(key => [key, {
        bars: _('Bars'),
        spectrum: _('Spectrum'),
        segments: _('Segments'),
        solid: _('Solid'),
        wave: _('Wave'),
        ribbon: _('Ribbon'),
    }[key]]);
    const shape = createComboRow({
        title: _('Shape'),
        choices: shapes,
        selectedKey: settings.get_string('eq-style'),
        onChange: code => settings.set_string('eq-style', code),
    });
    visualizer.add(shape);

    const rgba = new Gdk.RGBA();
    rgba.parse(settings.get_string('accent-color'));
    const colorButton = new Gtk.ColorDialogButton({
        dialog: new Gtk.ColorDialog({ with_alpha: false }),
        rgba,
        valign: Gtk.Align.CENTER,
    });
    colorButton.connect('notify::rgba', () => {
        const { red, green, blue } = colorButton.rgba;
        settings.set_string('accent-color', `#${[red, green, blue].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`);
    });
    pageSignalIds.push(settings.connect('changed::accent-color', () => {
        const color = new Gdk.RGBA();
        color.parse(settings.get_string('accent-color'));
        colorButton.rgba = color;
    }));
    const reset = new Gtk.Button({
        icon_name: 'edit-undo-symbolic',
        tooltip_text: _('Back to orange'),
        valign: Gtk.Align.CENTER,
        css_classes: ['flat'],
    });
    reset.connect('clicked', () => settings.reset('accent-color'));
    const color = new Adw.ActionRow({ title: _('Color'), use_markup: false });
    color.add_suffix(reset);
    color.add_suffix(colorButton);
    visualizer.add(color);

    return visualizer;
}
