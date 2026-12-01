import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

const GREEN = '#30d158';
const SETTLE_MS = 1500;
const PLUGGED = [1, 4, 5];

// Charging state is not charger presence: charge limits and full batteries can
// stop charging while AC remains connected. UPower.OnBattery tracks the source.
export class BatterySource {
    constructor(island, settings) {
        this._island = island;
        this._settings = settings;
        this._proxy = null;
        this._powerProxy = null;
        this._lastState = null;
        this._lastOnBattery = null;
        this._syncId = 0;
        this._destroyed = false;
        this._cancellable = new Gio.Cancellable();

        this._watchProxy('/org/freedesktop/UPower', 'org.freedesktop.UPower', proxy => {
            this._powerProxy = proxy;
            const onBattery = proxy.get_cached_property('OnBattery')?.unpack();
            this._lastOnBattery = typeof onBattery === 'boolean' ? onBattery : null;
        });
        this._watchProxy('/org/freedesktop/UPower/devices/DisplayDevice', 'org.freedesktop.UPower.Device', proxy => {
            this._proxy = proxy;
            this._lastState = proxy.get_cached_property('State')?.unpack() ?? null;
        });
    }

    _watchProxy(path, iface, ready) {
        Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.NONE, null,
            'org.freedesktop.UPower', path, iface, this._cancellable, (source, res) => {
                let proxy;
                try {
                    proxy = Gio.DBusProxy.new_for_bus_finish(res);
                } catch (e) {
                    if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`dynamic-island: UPower unavailable: ${e.message}`);
                    return;
                }
                this._lastState = this._proxy.get_cached_property('State')?.unpack();
                this._proxy.connectObject('g-properties-changed', () => this._onChanged(), this);
                this._pushStatus();
            });
    }

    destroy() {
        this._destroyed = true;
        this._cancellable.cancel();
        if (this._syncId)
            GLib.source_remove(this._syncId);
        this._syncId = 0;
        this._proxy?.disconnectObject(this);
        this._powerProxy?.disconnectObject(this);
        this._proxy = null;
        this._powerProxy = null;
        this._island = null;
        this._settings = null;
    }

    _pushStatus() {
        if (!this._proxy || !this._island)
            return;
        const state = this._proxy.get_cached_property('State')?.unpack() ?? 0;
        const isPresent = this._proxy.get_cached_property('IsPresent')?.unpack();
        // Desktops report no battery (state 0 or IsPresent false)
        if (!state || isPresent === false) {
            this._island.setBatteryStatus(null);
            return;
        }
        const percent = Math.round(this._proxy.get_cached_property('Percentage')?.unpack() ?? 0);
        const icon = this._proxy.get_cached_property('IconName')?.unpack() || 'battery-symbolic';
        this._island.setBatteryStatus({
            percent,
            icon,
            charging: PLUGGED.includes(state),
            fullyCharged: state === 4,
        });
    }

    _onChanged() {
        this._pushStatus();
        const state = this._proxy.get_cached_property('State')?.unpack();
        const percent = Math.round(this._proxy.get_cached_property('Percentage')?.unpack() ?? 0);
        const icon = this._proxy.get_cached_property('IconName')?.unpack() || 'battery-symbolic';
        const previous = this._lastState;
        this._lastState = state;
        // Desktops report no battery (state 0)
        if (state === previous || !state || !this._settings.get_boolean('show-battery'))
            return;
        const plugged = PLUGGED.includes(state);
        if (state === 4 && previous === 1)
            this._island.toast(icon, _('Fully charged · %d%%').format(percent), {color: GREEN});
        else if (plugged !== PLUGGED.includes(previous))
            this._island.toast(icon, _(plugged ? 'Charging · %d%%' : 'On battery · %d%%').format(percent), {color: plugged ? GREEN : null, level: percent / 100});
    }
}
