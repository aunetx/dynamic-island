import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class Positioner {
    constructor(island, settings, callbacks) {
        this._island = island;
        this._settings = settings;
        this._callbacks = callbacks;
        this._destroyed = false;
        this._slot = null;
        this._repositionLaterId = 0;
        this._lastLogSig = '';

        // Gap the clock shows through
        this.notchActor = new St.Widget({ visible: false, x_expand: true });
        this.notchActor.connect('notify::x', () => this.scheduleReposition());
        // The first show and content changes that keep the island's fixed size can leave the pill
        // misaligned around the clock until the next morph, so re-align on map and reallocation
        this._island.connect('notify::mapped', () => {
            if (!this._island.mapped)
                return;
            this.scheduleReposition();
            // Temporary probe for the first-show misplacement: re-check the placement shortly after
            // each map, so a placement computed from stale state corrects itself within a second
            for (const delay of [250, 1000]) {
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                    if (!this._destroyed)
                        this.scheduleReposition();
                    return GLib.SOURCE_REMOVE;
                });
            }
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

        // Empty slot: the notch island sits behind the clock, so it takes no room in the top bar.
        // A fixed layout guarantees no layout manager ever overrides the island's fixed position
        this._slot = new St.Widget({ width: 0, layout_manager: new Clutter.FixedLayout() });
        Main.panel._centerBox.insert_child_at_index(this._slot, 0);
        this._slot.add_child(this._island);

        const clock = Main.panel.statusArea.dateMenu.container;
        const sync = () => this.scheduleReposition();
        // notify::allocation also covers clock moves that change neither x nor width
        clock.connectObject('notify::allocation', sync, this);
        // A player can appear while the session is still starting up: reposition once the panel
        // itself has been allocated, as its height may still have been 0 when the island showed
        Main.panel.connectObject('notify::allocation', sync, this);
        console.log(`dynamic-island: placed in panel (clock=${clock.width.toFixed(1)}px, panelH=${Main.panel.height})`);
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

    // Defer repositioning to just before the next redraw: laters run after the frame's allocation
    // cycle, so the clock and island values read here are never one frame behind (an idle could be)
    scheduleReposition() {
        if (this._destroyed || this._repositionLaterId)
            return;
        this._repositionLaterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._repositionLaterId = 0;
            this.reposition();
            return GLib.SOURCE_REMOVE;
        });
    }

    reposition() {
        if (this._destroyed || !this._island.get_stage())
            return;
        // While morphing, the live size is the interpolated truth; at rest, use the preferred
        // size, as the island's size can be stale after a morph cut short by hiding the island
        const [w, h] = this._callbacks.isMorphing() && this._island.visible
            ? [this._island.width, this._island.height]
            : this._preferredSize();
        this.repositionForSize(w, h);
    }

    _preferredSize() {
        const w = this._island.get_preferred_width(-1)[1];
        return [w, this._island.get_preferred_height(w)[1]];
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
            ? this._callbacks.getGapCenter()
            : w / 2 + this._callbacks.getAnchorShift();
        // A notch-like rest hangs flush from the top edge; when it is on, the expanded island hangs
        // from there too (its height exceeds the panel's), so the top stays stuck during morphs
        const flush = this._settings.get_boolean('rest-notch');
        const y = flush ? 0 : Math.max(0, Math.floor((Main.panel.height - h) / 2));
        // Anchor in stage coordinates: this never depends on the clock and the slot sharing a
        // parent frame, as reading their local x would, and any intermediate container cancels out
        const clockX = clock.get_transformed_position()[0];
        const slotX = this._slot.get_transformed_position()[0];
        const x = Math.round(clockX + clock.width / 2 - slotX - anchor);
        this._setPosition(x, y);

        // Temporary diagnostics for the first-show misplacement: log whenever the placement or the
        // state it was computed from changes, so a session log shows exactly what was stale
        const sig = `${x},${y},${w},${h},${gapAligned}`;
        if (sig === this._lastLogSig)
            return;
        this._lastLogSig = sig;
        const alloc = this._island.allocation;
        console.log(`dynamic-island: placed at (${x},${y}) size=${w}x${h} gapAligned=${gapAligned} morphing=${this._callbacks.isMorphing()} exp=${this._callbacks.isExpanded()} ` +
            `gap=${this._callbacks.getGapCenter().toFixed(1)} shift=${this._callbacks.getAnchorShift().toFixed(1)} ` +
            `clock=${clockX.toFixed(1)}+${clock.width.toFixed(1)} (local ${clock.x.toFixed(1)}) slot=${slotX.toFixed(1)} (local ${this._slot.x.toFixed(1)})` +
            `${this._island.get_parent() === this._slot ? '' : '/BAD-PARENT'} ` +
            `alloc=${alloc.x1.toFixed(1)},${alloc.y1.toFixed(1)} ${(alloc.x2 - alloc.x1).toFixed(1)}x${(alloc.y2 - alloc.y1).toFixed(1)} ` +
            `panelH=${Main.panel.height}`);
    }

    // Detached before super.destroy() so Island can destroy its parent slot safely afterwards
    detachSlot() {
        const slot = this._slot;
        this._slot = null;
        return slot;
    }

    destroy() {
        this._destroyed = true;
        if (this._repositionLaterId) {
            global.compositor.get_laters().remove(this._repositionLaterId);
            this._repositionLaterId = 0;
        }
        Main.panel.disconnectObject(this);
        this._disconnectDateMenu();
        this._slot = null;
        this._island = null;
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
