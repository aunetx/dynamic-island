import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { loadIcon } from '../island/layout.js';
import { Slider } from './slider.js';

export class VolumeControl {
    constructor(grabActor, callbacks) {
        this._callbacks = callbacks;
        this._destroyed = false;
        this._volFillIdleId = 0;
        this._volLevel = 0;
        this._volMuted = false;
        this._lastNonZeroVol = 0.5;
        this._volIconName = 'volume-2';
        this._mixerControl = null;
        this._mixerStream = null;

        this.actor = new St.BoxLayout({
            style_class: 'di-volume-row',
            visible: false,
            reactive: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            text_direction: Clutter.TextDirection.LTR,
        });
        this.actor.connect('scroll-event', (_actor, event) => {
            if (event.get_flags() & Clutter.EventFlags.FLAG_POINTER_EMULATED)
                return Clutter.EVENT_STOP;
            const dir = event.get_scroll_direction();
            let delta = 0;
            if (dir === Clutter.ScrollDirection.UP) {
                delta = 0.04;
            } else if (dir === Clutter.ScrollDirection.DOWN) {
                delta = -0.04;
            } else if (dir === Clutter.ScrollDirection.SMOOTH) {
                const [, dy] = event.get_scroll_delta();
                if (!dy)
                    return Clutter.EVENT_STOP;
                const sign = (event.get_scroll_flags() & Clutter.ScrollFlags.INVERTED) ? 1 : -1;
                delta = Math.max(-0.05, Math.min(0.05, sign * dy * 0.04));
            } else {
                return Clutter.EVENT_PROPAGATE;
            }
            if (Math.abs(delta) >= 0.001)
                this._setVolume(this._volLevel + delta, true);
            return Clutter.EVENT_STOP;
        });

        this._volIcon = new St.Icon({ gicon: loadIcon('volume-2') });
        this._volMuteBtn = new St.Button({
            style_class: 'di-vol-btn',
            reactive: true,
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
            child: this._volIcon,
        });
        this._volMuteBtn.connect('clicked', () => this._toggleMute());

        this._slider = new Slider(grabActor, {
            onDrag: level => this._setVolume(level),
            onDragEnd: () => {
                this._syncPercentStyle();
                this._syncFromStream();
                this._callbacks.onDragEnd();
            },
        });
        this._slider.track.connect('notify::width', () => this.scheduleFillSync());
        this._slider.hitArea.connect('notify::hover', () => this._syncPercentStyle());

        this._volPercentLabel = new St.Label({
            style_class: 'di-vol-percent',
            y_align: Clutter.ActorAlign.CENTER,
            x_align: Clutter.ActorAlign.END,
            text: _('%d%%').format(0),
        });

        this.actor.add_child(this._volMuteBtn);
        this.actor.add_child(this._slider.hitArea);
        this.actor.add_child(this._volPercentLabel);
    }

    get isDragging() {
        return this._slider.dragging;
    }

    init() {
        try {
            this._mixerControl = Volume.getMixerControl();
            this._mixerControl.connectObject(
                'state-changed', () => this._bindDefaultSink(),
                'default-sink-changed', () => this._bindDefaultSink(),
                this
            );
            this._bindDefaultSink();
        } catch (e) {
            console.warn(`dynamic-island: volume control unavailable: ${e.message}`);
        }
    }

    updateLabels() {
        if (this._destroyed)
            return;
        const pct = this._volMuted ? 0 : Math.round(this._volLevel * 100);
        this._volMuteBtn.accessible_name = _(pct === 0 ? 'Unmute' : 'Mute');
        this._slider.hitArea.accessible_name = _('Volume');
        this._volPercentLabel.text = _('%d%%').format(pct);
    }

    scheduleFillSync() {
        if (this._destroyed || this._volFillIdleId)
            return;
        this._volFillIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._volFillIdleId = 0;
            this._applyFill();
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        this._destroyed = true;
        if (this._volFillIdleId) {
            GLib.Source.remove(this._volFillIdleId);
            this._volFillIdleId = 0;
        }
        this._slider.destroy();
        this._mixerStream?.disconnectObject(this);
        this._mixerStream = null;
        this._mixerControl?.disconnectObject(this);
        this._mixerControl = null;
        this._callbacks = null;
    }

    _bindDefaultSink() {
        if (this._destroyed)
            return;
        this._mixerStream?.disconnectObject(this);
        this._mixerStream = this._mixerControl?.get_default_sink() ?? null;
        if (this._mixerStream) {
            this._mixerStream.connectObject(
                'notify::volume', () => this._syncFromStream(),
                'notify::is-muted', () => this._syncFromStream(),
                this
            );
        }
        this._syncFromStream();
    }

    _syncFromStream() {
        if (this._destroyed || this._slider.dragging)
            return;
        const max = this._mixerControl?.get_vol_max_norm() || 65536;
        const muted = !this._mixerStream || this._mixerStream.is_muted;
        const rawLevel = this._mixerStream ? Math.max(0, Math.min(1, this._mixerStream.volume / max)) : 0;
        if (rawLevel > 0.005)
            this._lastNonZeroVol = rawLevel;
        this._volLevel = muted ? 0 : rawLevel;
        this._volMuted = muted || this._volLevel === 0;
        console.log(`dynamic-island[slider]: fromStream streamVol=${this._mixerStream?.volume} max=${max} muted=${muted} ` +
            `shown=${Math.round(this._volLevel * 100)} drag=${this._slider.dragging}`); // diagnostic (slider)
        this._updateDisplay(true);
    }

    _updateDisplay(animate) {
        if (this._destroyed)
            return;
        const pct = this._volMuted ? 0 : Math.round(this._volLevel * 100);
        this._volPercentLabel.text = _('%d%%').format(pct);
        this._volMuteBtn.accessible_name = _(pct === 0 ? 'Unmute' : 'Mute');
        const nextIcon = pct === 0 ? 'volume-x' : pct <= 35 ? 'volume-1' : 'volume-2';
        if (nextIcon !== this._volIconName) {
            this._volIconName = nextIcon;
            if (animate && this.actor.visible && this._volIcon.mapped) {
                this._volIcon.remove_all_transitions();
                this._volIcon.ease({
                    opacity: 75,
                    duration: 75,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onComplete: () => {
                        if (this._destroyed || this._volIconName !== nextIcon)
                            return;
                        this._volIcon.gicon = loadIcon(nextIcon);
                        this._volIcon.ease({
                            opacity: 255,
                            duration: 105,
                            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                        });
                    },
                });
            } else {
                this._volIcon.remove_all_transitions();
                this._volIcon.gicon = loadIcon(nextIcon);
                this._volIcon.opacity = 255;
            }
        }
        this._applyFill();
    }

    // The fill always snaps (see Slider.setValue); `animate` only softens the icon change
    _applyFill() {
        if (this._destroyed)
            return;
        this._slider.setValue(this._volLevel);
    }

    _syncPercentStyle() {
        if (this._destroyed)
            return;
        const active = this._slider.hitArea.hover || this._slider.dragging;
        if (active)
            this._volPercentLabel.add_style_class_name('di-vol-percent-active');
        else
            this._volPercentLabel.remove_style_class_name('di-vol-percent-active');
    }

    _setVolume(level, animate = false) {
        if (this._destroyed)
            return;
        const clamped = Math.max(0, Math.min(1, level));
        if (clamped > 0.005)
            this._lastNonZeroVol = clamped;
        this._volLevel = clamped;
        this._volMuted = clamped === 0;
        this._updateDisplay(animate && !this._slider.dragging);
        if (!this._mixerStream || !this._mixerControl)
            return;
        const max = this._mixerControl.get_vol_max_norm();
        const volume = Math.round(clamped * max);
        console.log(`dynamic-island[slider]: setVolume shown=${Math.round(clamped * 100)} raw=${volume} max=${max} ` +
            `muted=${this._mixerStream.is_muted} streamVol=${this._mixerStream.volume} drag=${this._slider.dragging}`); // diagnostic (slider)
        if (volume < 1) {
            this._mixerStream.volume = 0;
            if (!this._mixerStream.is_muted)
                this._mixerStream.change_is_muted(true);
        } else {
            this._mixerStream.volume = volume;
            if (this._mixerStream.is_muted)
                this._mixerStream.change_is_muted(false);
        }
        this._mixerStream.push_volume();
    }

    _toggleMute() {
        if (!this._mixerStream && this._mixerControl)
            this._bindDefaultSink();
        if (!this._mixerStream || !this._mixerControl)
            return;
        const muted = this._mixerStream.is_muted || this._mixerStream.volume === 0;
        const max = this._mixerControl.get_vol_max_norm() || 65536;
        if (muted) {
            if (this._mixerStream.volume === 0) {
                const restore = Math.max(0.05, Math.min(1, this._lastNonZeroVol || 0.35));
                this._mixerStream.volume = Math.round(restore * max);
                this._mixerStream.push_volume();
            }
            this._mixerStream.change_is_muted(false);
        } else {
            this._lastNonZeroVol = Math.max(0.05, Math.min(1, this._mixerStream.volume / max));
            this._mixerStream.change_is_muted(true);
        }
    }

}
