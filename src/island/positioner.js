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
        this._lastSlotIndex = -1;
        // Temporary diagnostics: proves which file and which island instance the logs come from
        console.log(`dynamic-island[${this._tag()}]: positioner created, code from ${import.meta.url}`);

        // Gap the clock shows through
        this.notchActor = new St.Widget({ visible: false, x_expand: true });
        this.notchActor.connect('notify::x', () => this.scheduleReposition());
        // The first show and content changes that keep the island's fixed size can leave the pill
        // misaligned around the clock until the next morph, so re-align on map and reallocation
        this._island.connect('notify::mapped', () => {
            if (!this._island.mapped) {
                console.log(`dynamic-island[${this._tag()}]: island unmapped`);
                return;
            }
            console.log(`dynamic-island[${this._tag()}]: island mapped`);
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
        // Panel rebuilds can re-insert the clock (or otherwise reorder the box) so that our slot
        // lands AFTER it: the pill then paints above the clock and is pushed a clock-width aside.
        // Watch the slot to restore the order and re-anchor as soon as anything moves it
        this._slot.connectObject('notify::allocation', () => this._syncSlot(clock), this);
        // A player can appear while the session is still starting up: reposition once the panel
        // itself has been allocated, as its height may still have been 0 when the island showed
        Main.panel.connectObject('notify::allocation', sync, this);
        console.log(`dynamic-island[${this._tag()}]: placed in panel (clock=${clock.width.toFixed(1)}px, panelH=${Main.panel.height})`);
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

        // Temporary diagnostics for the first-show misplacement: log the pill's and the clock's real
        // stage rectangles, and how far the applied anchor sits from the clock's centre (negative =
        // left). A non-zero offset means the applied position differs from the computed one.
        const alloc = this._island.allocation;
        const [pillX, pillY] = this._island.get_transformed_position();
        if (!Number.isFinite(pillX) || !Number.isFinite(pillY))
            return;
        const pillW = Math.round(alloc.x2 - alloc.x1);
        const pillH = Math.round(alloc.y2 - alloc.y1);
        const delta = Math.round((pillX + anchor - (clockX + clock.width / 2)) * 10) / 10;
        const sig = `${x},${y},${w},${h},${gapAligned},${pillX},${pillW},${delta}`;
        if (sig === this._lastLogSig)
            return;
        this._lastLogSig = sig;
        const chain = this._island.get_parent() === this._slot && this._slot.get_parent() === Main.panel._centerBox;
        console.log(`dynamic-island[${this._tag()}]: PILL stage=[${pillX.toFixed(0)},${pillY.toFixed(0)} ${pillW}x${pillH}] ` +
            `CLOCK stage=[${clockX.toFixed(0)},${clock.get_transformed_position()[1].toFixed(0)} ${Math.round(clock.width)}x${Math.round(clock.height)}] ` +
            `anchorOff=${delta.toFixed(1)}px ${Math.abs(delta) < 2 ? 'ALIGNED' : 'MISALIGNED'} ` +
            `set=(${x},${y}) size=${Math.round(w)}x${Math.round(h)} morphing=${this._callbacks.isMorphing()} gapAligned=${gapAligned} exp=${this._callbacks.isExpanded()} ` +
            `gap=${this._callbacks.getGapCenter().toFixed(1)} shift=${this._callbacks.getAnchorShift().toFixed(1)} ` +
            `chain=${chain ? 'ok' : 'BROKEN'} panelH=${Main.panel.height}`);
    }

    _tag() {
        return `i${this._island?._dbgId ?? '?'}`;
    }

    _syncSlot(clock) {
        if (this._destroyed || !this._slot)
            return;
        const box = this._slot.get_parent();
        if (!box)
            return;
        const children = box.get_children();
        const slotIndex = children.indexOf(this._slot);
        const clockIndex = children.indexOf(clock);
        if (slotIndex !== this._lastSlotIndex) {
            console.log(`dynamic-island[${this._tag()}]: slot index now ${slotIndex} of ${children.length} (clock at ${clockIndex})`);
            this._lastSlotIndex = slotIndex;
        }
        if (clockIndex !== -1 && slotIndex > clockIndex) {
            console.log(`dynamic-island[${this._tag()}]: re-inserting the slot below the clock`);
            box.set_child_below_sibling(this._slot, clock);
        }
        this.scheduleReposition();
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
        this._slot?.disconnectObject(this);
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
