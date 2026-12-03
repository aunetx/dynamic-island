import Clutter from 'gi://Clutter';
import St from 'gi://St';

// Horizontal track-and-fill slider shared by the volume and seek controls. Dragging grabs the
// pointer through grabActor, so motion outside the island keeps updating the value.
export class Slider {
    constructor(grabActor, callbacks) {
        this._grabActor = grabActor;
        this._callbacks = callbacks;
        this._dragging = false;
        this._grab = null;
        this._eventId = 0;
        this._fillTarget = -1;

        this.hitArea = new St.Widget({
            reactive: true,
            track_hover: true,
            x_expand: true,
            height: 22,
            y_align: Clutter.ActorAlign.CENTER,
            text_direction: Clutter.TextDirection.LTR,
            layout_manager: new Clutter.BinLayout(),
        });
        this.track = new St.BoxLayout({
            style_class: 'di-vol-track',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            height: 6,
            y_align: Clutter.ActorAlign.CENTER,
            clip_to_allocation: true,
            text_direction: Clutter.TextDirection.LTR,
        });
        this.fill = new St.Widget({ style_class: 'di-vol-fill', x_expand: false, y_expand: true, width: 0 });
        this.track.add_child(this.fill);
        // Hover preview: the track is a horizontal box, so the gain preview laid out after the
        // fill starts exactly at the fill's end, showing the part a click would add. The ghost
        // overlays the fill's tail (shifted back) to dim the part a click would remove.
        this.preview = new St.Widget({ style_class: 'di-vol-fill-preview', x_expand: false, y_expand: true, width: 0 });
        this.ghost = new St.Widget({ style_class: 'di-vol-fill-ghost', x_expand: false, y_expand: true, width: 0 });
        this.track.add_child(this.preview);
        this.track.add_child(this.ghost);
        this.hitArea.add_child(this.track);

        this.hitArea.connect('notify::hover', () => this._syncStyle());
        this.hitArea.connect('motion-event', (_actor, event) => this._syncPreview(event));
        this.hitArea.connect('leave-event', () => this._clearPreview());
        this.hitArea.connect('button-press-event', (_actor, event) => {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;
            this.startDrag(event);
            return Clutter.EVENT_STOP;
        });
    }

    get dragging() {
        return this._dragging;
    }

    // level in [0, 1]; animate eases the fill while idle, otherwise it snaps
    setValue(level, animate) {
        if (!this.track.mapped)
            return;
        const trackWidth = this.track.width;
        if (trackWidth <= 0)
            return;
        const targetWidth = Math.round(trackWidth * Math.max(0, Math.min(1, level)));
        if (targetWidth === this._fillTarget)
            return;
        this._fillTarget = targetWidth;
        if (animate && this.hitArea.visible && !this._dragging) {
            this.fill.ease({
                width: targetWidth,
                duration: 170,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        } else {
            this.fill.remove_all_transitions();
            this.fill.width = targetWidth;
        }
    }

    // Level under the pointer for this event, or null when the track has no size yet
    valueFromEvent(event) {
        const [stageX] = event.get_coords();
        const [trackX] = this.track.get_transformed_position();
        const [transformedW] = this.track.get_transformed_size();
        const width = transformedW > 0 ? transformedW : this.track.width;
        if (width <= 0)
            return null;
        return Math.max(0, Math.min(1, (stageX - trackX) / width));
    }

    startDrag(event) {
        if (this._dragging || !this._grabActor)
            return;
        this._endDrag();
        this._dragging = true;
        this._grab = global.stage.grab(this._grabActor);
        this._eventId = this._grabActor.connect('event', (_actor, ev) => this._onDragEvent(ev));
        this._clearPreview();
        this._syncStyle();
        const level = this.valueFromEvent(event);
        if (level !== null)
            this._callbacks.onDrag(level);
    }

    _onDragEvent(ev) {
        try {
            const type = ev.type();
            if (type === Clutter.EventType.ENTER || type === Clutter.EventType.LEAVE)
                return Clutter.EVENT_PROPAGATE;
            if (type === Clutter.EventType.MOTION || type === Clutter.EventType.TOUCH_UPDATE) {
                if (type === Clutter.EventType.MOTION && (ev.get_state() & Clutter.ModifierType.BUTTON1_MASK) === 0) {
                    this._endDrag();
                    return Clutter.EVENT_STOP;
                }
                const level = this.valueFromEvent(ev);
                if (level !== null)
                    this._callbacks.onDrag(level);
                return Clutter.EVENT_STOP;
            }
            if ((type === Clutter.EventType.BUTTON_RELEASE && ev.get_button() === Clutter.BUTTON_PRIMARY) ||
                type === Clutter.EventType.TOUCH_END || type === Clutter.EventType.TOUCH_CANCEL) {
                if (type === Clutter.EventType.BUTTON_RELEASE) {
                    const level = this.valueFromEvent(ev);
                    if (level !== null)
                        this._callbacks.onDrag(level);
                }
                this._endDrag();
                return Clutter.EVENT_STOP;
            }
            if (type === Clutter.EventType.KEY_PRESS && ev.get_key_symbol() === Clutter.KEY_Escape) {
                this._endDrag();
                return Clutter.EVENT_STOP;
            }
        } catch (e) {
            this._endDrag();
            console.error(e);
        }
        return Clutter.EVENT_PROPAGATE;
    }

    // Shows, from the pointer position alone, what a click would change: the segment between
    // the current value and the hovered one lights up (to be added) or dims (to be removed)
    _syncPreview(event) {
        if (this._dragging)
            return;
        this._setPreview(this.valueFromEvent(event));
    }

    _setPreview(level) {
        if (level === null || !this.track.mapped)
            return;
        const trackWidth = this.track.width;
        if (trackWidth <= 0)
            return;
        const current = this.fill.width;
        const hovered = Math.round(trackWidth * level);
        if (hovered >= current) {
            this.preview.width = hovered - current;
            this.ghost.width = 0;
            this.ghost.translation_x = 0;
        } else {
            this.preview.width = 0;
            this.ghost.width = current - hovered;
            this.ghost.translation_x = hovered - current;
        }
    }

    _clearPreview() {
        this.preview.width = 0;
        this.ghost.width = 0;
        this.ghost.translation_x = 0;
    }

    _syncStyle() {
        // While hovering the preview shows what would change; the whole track only lights up
        // once the value is actually being dragged
        const active = this._dragging;
        if (active)
            this.track.add_style_class_name('di-vol-track-active');
        else
            this.track.remove_style_class_name('di-vol-track-active');
    }

    _endDrag() {
        if (this._eventId && this._grabActor) {
            this._grabActor.disconnect(this._eventId);
            this._eventId = 0;
        }
        if (this._grab) {
            this._grab.dismiss();
            this._grab = null;
        }
        if (!this._dragging)
            return;
        this._dragging = false;
        this._syncStyle();
        this._callbacks.onDragEnd();
    }

    destroy() {
        this._endDrag();
        this._grabActor = null;
        this._callbacks = null;
    }
}
