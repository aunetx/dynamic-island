import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class Positioner {
    constructor(island, topRow, settings, callbacks) {
        this._island = island;
        this._topRow = topRow;
        this._settings = settings;
        this._callbacks = callbacks;
        this._destroyed = false;
        this._slot = null;
        this._repositionIdleId = 0;

        // Gap the clock shows through
        this.notchActor = new St.Widget({ visible: false, x_expand: true });
        this.notchActor.connect('notify::x', () => this.scheduleReposition());
        // The first show and content changes that keep the island's fixed size can leave the pill
        // misaligned around the clock until the next morph, so re-align on map and reallocation
        this._island.connect('notify::mapped', () => {
            if (this._island.mapped)
                this.scheduleReposition();
        });
        this._island.connect('notify::allocation', () => this.scheduleReposition());
    }

    get slot() {
        return this._slot;
    }

    get isNotch() {
        return !!Main.panel.statusArea.dateMenu;
    }

    // Puts the island in the top bar, wrapped around the clock like the iPhone island around the camera
    place() {
        if (this._destroyed || this._slot || !Main.panel.statusArea.dateMenu)
            return;
        this._callbacks.onBeforeReplace();

        // Empty slot: the notch island sits behind the clock, so it takes no room in the top bar
        this._slot = new St.Widget({ width: 0 });
        Main.panel._centerBox.insert_child_at_index(this._slot, 0);
        this._slot.add_child(this._island);

        const clock = Main.panel.statusArea.dateMenu.container;
        const sync = () => this.scheduleReposition();
        // notify::allocation also covers clock moves that change neither x nor width
        clock.connectObject('notify::allocation', sync, this);
        const dateMenu = Main.panel.statusArea.dateMenu;
        dateMenu.connectObject('notify::hover', () => this._callbacks.onHover(), this);
        dateMenu.menu.connectObject('open-state-changed', () => this._callbacks.onHover(), this);
        this.notchActor.width = this._gapWidth(clock);
        this.scheduleReposition();

        // Reparenting cuts the show animation short, which would leave a shown island invisible
        if (this._callbacks.isShown()) {
            this._island.remove_all_transitions();
            this._island.set({ opacity: 255, scale_x: 1, scale_y: 1 });
        } else {
            // Same for the hide animation: without its onComplete the island would stay around, empty and clickable
            this._island.remove_all_transitions();
            this._island.hide();
        }
        this._callbacks.onAfterReplace();
    }

    // Defer repositioning past Clutter's allocation cycle to avoid invalidating stage views mid-allocation
    scheduleReposition() {
        if (this._destroyed || this._repositionIdleId)
            return;
        this._repositionIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._repositionIdleId = 0;
            this.reposition();
            return GLib.SOURCE_REMOVE;
        });
    }

    reposition() {
        if (this._destroyed || !this._island.get_stage())
            return;
        const w = this._island.visible && this._island.width > 0
            ? this._island.width
            : this._island.get_preferred_width(-1)[1];
        const h = this._island.visible && this._island.height > 0
            ? this._island.height
            : this._island.get_preferred_height(w)[1];
        this.repositionForSize(w, h);
    }

    repositionForSize(w, h) {
        if (this._destroyed || !this._island.get_stage())
            return;
        // Line the gap (or the whole expanded island) up with the clock
        const clock = Main.panel.statusArea.dateMenu.container;
        if (this.notchActor.width !== this._gapWidth(clock))
            this.notchActor.width = this._gapWidth(clock);
        const gapAligned = this.notchActor.visible && this._island.visible && !this._callbacks.isMorphing();
        const anchor = gapAligned
            ? this._topRow.x + this.notchActor.x + this.notchActor.width / 2
            : w / 2 + this._callbacks.getAnchorShift();
        // A notch-like rest hangs flush from the top edge; when it is on, the expanded island hangs
        // from there too (its height exceeds the panel's), so the top stays stuck during morphs
        const flush = this._settings.get_boolean('rest-notch');
        const y = flush ? 0 : Math.max(0, Math.floor((Main.panel.height - h) / 2));
        this._setPosition(Math.round(clock.x + clock.width / 2 - this._slot.x - anchor), y);
    }

    // Detached before super.destroy() so Island can destroy its parent slot safely afterwards
    detachSlot() {
        const slot = this._slot;
        this._slot = null;
        return slot;
    }

    destroy() {
        this._destroyed = true;
        if (this._repositionIdleId) {
            GLib.Source.remove(this._repositionIdleId);
            this._repositionIdleId = 0;
        }
        this._disconnectDateMenu();
        this._slot = null;
        this._island = null;
        this._topRow = null;
        this._settings = null;
        this._callbacks = null;
    }

    // Width of the transparent gap showing the clock: the clock widget plus the configured
    // margin on each side. The clock paints above the island, so a negative margin tightens
    // the gap past the widget's own padding without covering its text.
    _gapWidth(clock) {
        return clock.width + 2 * this._settings.get_int('clock-margin');
    }

    _disconnectDateMenu() {
        Main.panel.statusArea.dateMenu?.container.disconnectObject(this);
        Main.panel.statusArea.dateMenu?.disconnectObject(this);
        Main.panel.statusArea.dateMenu?.menu.disconnectObject(this);
    }

    _setPosition(x, y) {
        if (!this._island.fixed_position_set || this._island.x !== x || this._island.y !== y)
            this._island.set_position(x, y);
    }
}
