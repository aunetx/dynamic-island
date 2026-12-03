import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

// FixedLayout that keeps the container's preferred width at zero: the fill and hover layers are
// hand-positioned inside the track, and their widths must never feed back into the row's
// preferred size — the island sizes itself to its content, so a wider fill would ask for a wider
// island, which would widen the track, which would recompute a wider fill, and so on (the same
// loop in reverse made the fill collapse towards zero while its value stayed correct)
const TrackLayout = GObject.registerClass(
    class TrackLayout extends Clutter.FixedLayout {
        vfunc_get_preferred_width(_container, _forHeight) {
            return [0, 0];
        }
    });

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
        this._hoverLevel = null;
        this._pendingLevel = null;

        this.hitArea = new St.Widget({
            reactive: true,
            track_hover: true,
            x_expand: true,
            height: 22,
            y_align: Clutter.ActorAlign.CENTER,
            text_direction: Clutter.TextDirection.LTR,
            layout_manager: new Clutter.BinLayout(),
        });
        // Fixed layout: the layers are positioned by hand, and the layout manager hides their
        // widths from the row's preferred size (see TrackLayout) — the track only ever gets its
        // width from the row's own layout, never from what it paints inside
        this.track = new St.Widget({
            style_class: 'di-vol-track',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            height: 6,
            y_align: Clutter.ActorAlign.CENTER,
            clip_to_allocation: true,
            text_direction: Clutter.TextDirection.LTR,
            layout_manager: new TrackLayout(),
        });
        // Three full-track layers stacked on top of each other, each doing its own job: the track
        // paints the background, the fill paints the active value, and the hover layer paints
        // from the left edge up to the pointer position, on top of both — so only what a click
        // would change stands out, without any side-by-side segment syncing. When the pointer is
        // past the fill the layer marks what would be added, and before it, it dims what would
        // be removed; the same actor just switches between the two colors
        this.fill = new St.Widget({ style_class: 'di-vol-fill', x: 0, y: 0, width: 0, height: 6 });
        this.preview = new St.Widget({ style_class: 'di-vol-fill-preview', x: 0, y: 0, width: 0, height: 6, opacity: 0 });
        this.track.add_child(this.fill);
        this.track.add_child(this.preview);
        this.hitArea.add_child(this.track);
        this.track.connect('notify::width', () => this._syncPreviewActors());
        // A setValue can land while the island is mid-morph and the track is not mapped yet
        // (e.g. a click on the idle-expanded volume slider waking it up): keep the level and
        // apply it as soon as the track is back, so the fill never misses a click
        this.track.connect('notify::mapped', () => {
            if (!this.track.mapped || this._pendingLevel === null)
                return;
            const level = this._pendingLevel;
            this._pendingLevel = null;
            this.setValue(level);
        });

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

    // level in [0, 1]; the fill always snaps — easing an allocation property like width is what
    // spams the "needs an allocation" Clutter warnings while the island relayouts
    setValue(level) {
        if (!this.track.mapped || this.track.width <= 0) {
            this._pendingLevel = level;
            return;
        }
        const trackWidth = this.track.width;
        const targetWidth = Math.round(trackWidth * Math.max(0, Math.min(1, level)));
        if (targetWidth === this._fillTarget)
            return;
        this._fillTarget = targetWidth;
        this.fill.remove_all_transitions();
        this.fill.width = targetWidth;
        this._syncPreviewActors();
    }

    // Level under the pointer for this event, or null when the track has no size yet.
    // transform_stage_point folds the whole current transform into one read, so the pointer
    // position and the track geometry can never disagree the way separate stage-space reads do
    valueFromEvent(event) {
        const [stageX] = event.get_coords();
        const [ok, localX] = this.track.transform_stage_point(stageX, 0);
        const width = this.track.width;
        if (!ok || width <= 0)
            return null;
        return Math.max(0, Math.min(1, localX / width));
    }

    startDrag(event) {
        // TEMPORARY diagnostic — remove before merge
        console.log(`dynamic-island[slider]: press dragging=${this._dragging} mapped=${this.track.mapped} w=${Math.round(this.track.width)} hover=${this._hoverLevel}`);
        // A lost release must never swallow the next press
        if (this._dragging)
            this._endDrag();
        if (!this._grabActor)
            return;
        // The strip follows the press right away: the level comes from the press itself, with the
        // last hover level as fallback when the track has no usable geometry yet. It is applied
        // before the grab and the style change, so nothing can get in its way
        const level = this.valueFromEvent(event) ?? this._hoverLevel;
        if (level !== null) {
            this.setValue(level);
            // TEMPORARY diagnostic — remove before merge
            console.log(`dynamic-island[slider]: press applied level=${level.toFixed(3)} fill=${Math.round(this.fill.width)}`);
        }
        this._dragging = true;
        this._grab = global.stage.grab(this._grabActor);
        this._eventId = this._grabActor.connect('event', (_actor, ev) => this._onDragEvent(ev));
        this._clearPreview();
        this._syncStyle();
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

    // Shows, from the pointer position alone, what a click would change
    _syncPreview(event) {
        if (this._dragging)
            return;
        this._setPreview(this.valueFromEvent(event));
    }

    _setPreview(level) {
        const had = this._hoverLevel != null;
        const has = level != null;
        this._hoverLevel = level;
        this._syncPreviewActors();
        if (has === had)
            return;
        // The layer itself follows the pointer instantly — easing it on every motion event read
        // as lag — so the animation is only this short fade when it appears or disappears
        this.preview.remove_all_transitions();
        this.preview.ease({
            opacity: has ? 255 : 0,
            duration: 120,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    // Sizes the hover layer from the pointer position; a null level collapses it, hiding it.
    // Past the fill it uses the light "would add" color, before it the dim "would remove" one
    _syncPreviewActors() {
        if (!this.track.mapped)
            return;
        const trackWidth = this.track.width;
        if (trackWidth <= 0 || this._fillTarget < 0)
            return;
        const level = this._dragging ? null : this._hoverLevel;
        const hovered = level == null
            ? 0
            : Math.round(trackWidth * Math.max(0, Math.min(1, level)));
        const gain = level == null || hovered >= this._fillTarget;
        const styleClass = gain ? 'di-vol-fill-preview' : 'di-vol-fill-ghost';
        if (this.preview.style_class !== styleClass)
            this.preview.style_class = styleClass;
        this._place(this.preview, 0, hovered);
    }

    _place(actor, x, width) {
        if (actor.x !== x)
            actor.x = x;
        if (actor.width !== width)
            actor.width = width;
    }

    _clearPreview() {
        this._setPreview(null);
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
        this._pendingLevel = null;
    }
}
