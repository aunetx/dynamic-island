import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { createChoiceRow, createComboRow } from './widgets.js';

const SHAPE_KEYS = ['bars', 'spectrum', 'segments', 'solid', 'wave', 'ribbon'];
const ART_SHAPE_KEYS = ['auto', 'circle', 'rounded', 'square'];
const ART_BORDER_KEYS = ['none', 'subtle', 'white', 'accent'];
const FEATURE_KEYS = ['show-volume', 'show-battery', 'show-recording', 'show-bluetooth', 'show-progress'];

export function buildCoverGroup(settings) {
    const cover = new Adw.PreferencesGroup({ title: _('Cover art') });

    const artSize = new Adw.SpinRow({
        title: _('Size'),
        subtitle: _('Resting island, in pixels. Above 32 the island gets taller than the top bar'),
        use_markup: false,
        adjustment: new Gtk.Adjustment({ lower: 16, upper: 40, step_increment: 1, page_increment: 4 }),
    });
    settings.bind('art-size', artSize, 'value', Gio.SettingsBindFlags.DEFAULT);
    cover.add(artSize);

    const artSizeExpanded = new Adw.SpinRow({
        title: _('Expanded size'),
        subtitle: _('Details view, in pixels'),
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

export function buildFeaturesGroup(settings) {
    const features = new Adw.PreferencesGroup({ title: _('Show in island') });
    for (const key of FEATURE_KEYS) {
        const props = { title: {
            'show-volume': _('Take over system OSD (Volume & brightness)'),
            'show-battery': _('Charger'),
            'show-recording': _('Screen recording'),
            'show-bluetooth': _('Bluetooth devices'),
            'show-progress': _('Download and copy progress'),
        }[key], use_markup: false };
        if (key === 'show-volume')
            props.subtitle = _("Show keyboard volume and brightness changes inside the island instead of Ubuntu's default pop-up; turn off to use the standard system OSD");
        const row = new Adw.SwitchRow(props);
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        features.add(row);
    }
    return features;
}
