import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export function buildGeneralGroup(settings) {
    const general = new Adw.PreferencesGroup({ title: _('General') });

    const alwaysVisible = new Adw.SwitchRow({
        title: _('Always visible'),
        subtitle: _('Keep the island on screen as an empty black pill when nothing is playing'),
        use_markup: false,
    });
    settings.bind('always-visible', alwaysVisible, 'active', Gio.SettingsBindFlags.DEFAULT);
    general.add(alwaysVisible);

    const idleVolume = new Adw.SwitchRow({
        title: _('Volume slider when idle'),
        subtitle: _('Open the volume slider on hover or click when nothing is playing'),
        use_markup: false,
    });
    settings.bind('idle-expand-volume', idleVolume, 'active', Gio.SettingsBindFlags.DEFAULT);
    settings.bind('always-visible', idleVolume, 'sensitive', Gio.SettingsBindFlags.GET);
    general.add(idleVolume);

    return general;
}
