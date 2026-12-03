import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Pango from 'gi://Pango';
import St from 'gi://St';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { ART_BORDER, ART_MAX_BYTES, loadIcon, toGicon } from '../island/layout.js';
import { Slider } from './slider.js';

export class MediaView {
    constructor(settings, callbacks) {
        this._settings = settings;
        this._callbacks = callbacks;
        this._destroyed = false;
        this._player = null;
        this._playing = false;
        this._hasMusic = false;
        this._trackKey = null;
        this._artBackground = '';
        this._artCancellable = new Gio.Cancellable();
        this._lastArtRadius = 0;
        this._canShuffle = false;
        this._canLoop = false;
        this._canSeek = false;
        this._shuffle = false;
        this._loopStatus = 'None';
        this._trackId = null;
        this._lengthUs = 0;
        this._positionUs = 0;
        this._seekTimerId = 0;
        this._seekProxy = null;
        this._seekFillIdleId = 0;
        this._seekGraceUntil = 0;

        this.artActor = new St.Bin({ style_class: 'di-art', pivot_point: new Graphene.Point({ x: 0.5, y: 0.5 }) });

        this.textActor = new St.BoxLayout({ style_class: 'di-text', x_expand: true, y_align: Clutter.ActorAlign.CENTER });
        // Through the layout manager: St.BoxLayout has `vertical` up to GNOME 47 and `orientation` from 48
        this.textActor.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        // Hovering the source label reveals which player a click would switch to
        this.sourceActor = new St.BoxLayout({
            style_class: 'di-source',
            visible: false,
            reactive: true,
            track_hover: true,
        });
        this._sourceIcon = new St.Icon({ style_class: 'di-source-icon' });
        this._sourceLabel = new St.Label({ style_class: 'di-source-label', y_align: Clutter.ActorAlign.CENTER });
        // The current and oncoming names share a BinLayout stack, so the row's size never changes on hover
        this._sourceLabelStack = new St.Widget({ layout_manager: new Clutter.BinLayout() });
        this._switchLabel = new St.Label({
            style_class: 'di-switch-label',
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
            opacity: 0,
        });
        this._sourceLabelStack.add_child(this._sourceLabel);
        this._sourceLabelStack.add_child(this._switchLabel);
        this.sourceActor.add_child(this._sourceIcon);
        this.sourceActor.add_child(this._sourceLabelStack);
        this._switchActive = false;
        this._iconShowsIncoming = false;
        this._currentSourceIcon = null;
        this.sourceActor.connect('notify::hover', () => this.syncSwitchHint());
        this.sourceActor.connect('button-press-event', () => {
            this._callbacks.onSwitchPlayer?.();
            return Clutter.EVENT_STOP;
        });
        this.textActor.add_child(this.sourceActor);
        this._title = new St.Label({ style_class: 'di-title' });
        this.artistActor = new St.Label({ style_class: 'di-artist', visible: false });
        this._title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this.artistActor.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this.textActor.add_child(this._title);
        this.textActor.add_child(this.artistActor);

        this.controlsActor = new St.BoxLayout({ visible: false, y_align: Clutter.ActorAlign.CENTER });
        // Vertical group that gathers the shuffle and loop buttons when they share one side
        // of the playback buttons (see _layoutControls); empty and detached in the split layout
        this._toggleStack = new St.BoxLayout({
            style_class: 'di-btn-stack',
            y_align: Clutter.ActorAlign.CENTER,
        });
        // St.BoxLayout has `vertical` up to GNOME 47 and `orientation` from 48
        this._toggleStack.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._shuffleButton = this._button('shuffle', () => this._toggleShuffle(), true);
        this._shuffleButton.add_style_class_name('di-btn-shuffle');
        this.controlsActor.add_child(this._shuffleButton);
        this._prevButton = this._button('previous', () => this._player?.previous());
        this.controlsActor.add_child(this._prevButton);
        this._playButton = this._button('pause', () => this._player?.playPause());
        this._playButton.add_style_class_name('di-play');
        this.controlsActor.add_child(this._playButton);
        this._nextButton = this._button('next', () => this._player?.next());
        this.controlsActor.add_child(this._nextButton);
        this._loopButton = this._button('repeat', () => this._toggleLoop(), true);
        this._loopButton.add_style_class_name('di-btn-loop');
        this.controlsActor.add_child(this._loopButton);
        // Hovering either toggle can change how the stacked pair is shaped (see _syncToggleShape)
        for (const button of [this._shuffleButton, this._loopButton])
            button.connectObject('notify::hover', () => this._syncToggleShape(), this);
        this._layoutControls();

        // Seekbar, using the same track-and-fill UI as the volume control
        this.seekActor = new St.BoxLayout({
            style_class: 'di-volume-row',
            visible: false,
            reactive: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            text_direction: Clutter.TextDirection.LTR,
        });
        this._seekLevel = 0;
        this._seekSlider = new Slider(this._callbacks.grabActor, {
            onDrag: level => {
                this._seekLevel = level;
                console.log(`dynamic-island[slider]: seek onDrag level=${level.toFixed(3)}`); // diagnostic (slider)
                this._seekSlider.setValue(level);
            },
            onDragEnd: () => this._commitSeek(),
        });
        this._seekSlider.track.connect('notify::width', () => this._scheduleSeekFill());
        this._seekElapsedLabel = new St.Label({
            style_class: 'di-vol-percent',
            y_align: Clutter.ActorAlign.CENTER,
            x_align: Clutter.ActorAlign.END,
            text: '0:00',
        });
        this._seekTotalLabel = new St.Label({
            style_class: 'di-vol-percent',
            y_align: Clutter.ActorAlign.CENTER,
            text: '0:00',
        });
        this.seekActor.add_child(this._seekElapsedLabel);
        this.seekActor.add_child(this._seekSlider.hitArea);
        this.seekActor.add_child(this._seekTotalLabel);
        this.seekActor.connect('notify::mapped', () => {
            if (this.seekActor.mapped) {
                this._scheduleSeekFill();
                // The cached position can be up to a second old: re-read it as the bar appears
                this._refreshPosition();
            }
        });
    }

    get hasMusic() {
        return this._hasMusic;
    }

    get playing() {
        return this._playing;
    }

    get hasSourceName() {
        return !!this._sourceLabel.text;
    }

    _button(name, callback, small = false) {
        const button = new St.Button({
            style_class: small ? 'di-btn di-btn-sm' : 'di-btn',
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({ gicon: loadIcon(name) }),
        });
        button.connect('clicked', callback);
        return button;
    }

    // The seekbar is only worth showing for tracks with a known length
    get seekable() {
        return this._hasMusic && this._canSeek && this._settings.get_boolean('show-seekbar');
    }

    updateLabels() {
        if (this._destroyed)
            return;
        this._prevButton.accessible_name = _('Previous track');
        this._playButton.accessible_name = _(this._playing ? 'Pause' : 'Play');
        this._nextButton.accessible_name = _('Next track');
        this._shuffleButton.accessible_name = _('Shuffle');
        this._loopButton.accessible_name = _('Loop');
        this.sourceActor.accessible_name = _('Switch player');
    }

    // Public so the island can reserve the hint's space while measuring the expand morph
    syncSwitchHint() {
        const next = this._hasMusic && this._callbacks.isExpanded()
            ? this._callbacks.peekNextSource?.() ?? null
            : null;
        this._switchLabel.visible = !!next;
        if (!next) {
            this._switchActive = false;
            this._sourceLabel.opacity = 255;
            this._syncSourceIcon(null);
            return;
        }
        if (this._switchLabel.text !== next.name)
            this._switchLabel.text = next.name;
        const active = this.sourceActor.hover;
        this._syncSourceIcon(active ? next : null);
        if (active === this._switchActive)
            return;
        this._switchActive = active;
        const fades = [
            [this._sourceLabel, active ? 0 : 255],
            [this._switchLabel, active ? 255 : 0],
        ];
        for (const [actor, opacity] of fades) {
            actor.remove_all_transitions();
            actor.ease({ opacity, duration: 220, mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD });
        }
    }

    // On hover the app icon becomes the oncoming player's, crossfading through a short dim
    _syncSourceIcon(incoming) {
        const wantIncoming = !!incoming;
        if (wantIncoming === this._iconShowsIncoming)
            return;
        this._iconShowsIncoming = wantIncoming;
        this._sourceIcon.remove_all_transitions();
        this._sourceIcon.ease({
            opacity: 0,
            duration: 90,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                if (this._destroyed)
                    return;
                this._sourceIcon.gicon = wantIncoming ? toGicon(incoming.icon) : this._currentSourceIcon;
                this._sourceIcon.ease({
                    opacity: 255,
                    duration: 130,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                });
            },
        });
    }

    // source is the app playing: {name, icon}
    setPlayer(player, source) {
        if (this._destroyed)
            return;
        this._player = player;
        this._hasMusic = !!player && !!player.trackTitle && player.status !== 'Stopped';
        // Kept here: the timers below would throw reading a player the shell just closed, which stops them
        this._playing = this._hasMusic && player.status === 'Playing';
        this._syncCapabilities(player);
        if (this._hasMusic) {
            this._playButton.child.gicon = loadIcon(player.status === 'Playing' ? 'pause' : 'play');
            this._playButton.accessible_name = _(this._playing ? 'Pause' : 'Play');
            this._sourceIcon.gicon = toGicon(source.icon);
            this._currentSourceIcon = this._sourceIcon.gicon;
            this._iconShowsIncoming = false;
            this._sourceLabel.text = source.name;
            this.sourceActor.visible = this._callbacks.isExpanded() && !!source.name;
            const key = `${player.trackTitle}\n${player.trackArtists.join(', ')}\n${player.trackCoverUrl}`;
            if (key !== this._trackKey) {
                this._trackKey = key;
                this._swapTrack(player);
            }
        }
        this.syncSwitchHint();
    }

    raisePlayer() {
        if (this._hasMusic)
            this._player?.raise();
    }

    // Re-reads the player's MPRIS capabilities and state. A property missing from the proxy's
    // cache means the player does not expose it, which hides the matching button.
    _syncCapabilities(player) {
        const proxy = this._hasMusic ? player?._playerProxy ?? null : null;
        if (proxy !== this._seekProxy) {
            this._seekProxy?.disconnectObject(this);
            this._seekProxy = proxy;
            proxy?.connectObject('g-signal', (_p, _sender, signal) => {
                if (signal === 'Seeked')
                    this._refreshPosition();
            }, this);
            this._positionUs = 0;
            this._seekGraceUntil = 0;
        }
        const shuffle = proxy?.get_cached_property('Shuffle') ?? null;
        const loop = proxy?.get_cached_property('LoopStatus') ?? null;
        this._canShuffle = shuffle !== null;
        this._shuffle = shuffle?.unpack() ?? false;
        this._canLoop = loop !== null;
        this._loopStatus = loop?.unpack() ?? 'None';
        this._canSeek = proxy?.get_cached_property('CanSeek')?.unpack() ?? false;
        const metadata = proxy?.Metadata ?? null;
        this._trackId = metadata?.['mpris:trackid']?.deepUnpack() ?? null;
        this._lengthUs = metadata?.['mpris:length']?.deepUnpack() ?? 0;
        this._syncControls();
        this._applySeekFill();
        this._updateSeekLabels();
        this._refreshPosition();
        this.syncSeekTimer();
    }

    syncControls() {
        if (this._destroyed)
            return;
        this._syncControls();
    }

    _syncControls() {
        this._layoutControls();
        this._shuffleButton.visible = this._hasMusic && this._settings.get_boolean('show-shuffle') && this._canShuffle;
        this._loopButton.visible = this._hasMusic && this._settings.get_boolean('show-loop') && this._canLoop;
        if (this._shuffle)
            this._shuffleButton.add_style_class_name('di-btn-active');
        else
            this._shuffleButton.remove_style_class_name('di-btn-active');
        this._loopButton.child.gicon = loadIcon(this._loopStatus === 'Track' ? 'repeat-1' : 'repeat');
        if (this._loopStatus !== 'None')
            this._loopButton.add_style_class_name('di-btn-active');
        else
            this._loopButton.remove_style_class_name('di-btn-active');
        // An empty stack would still reserve its margin, so only show it with a visible toggle
        this._toggleStack.visible = this._shuffleButton.visible || this._loopButton.visible;
        this._syncToggleShape();
    }

    // Shapes the stacked toggles: each one keeps its full round pill on its own, and the pair
    // takes the Adwaita linked look — round outside, straight where the two meet — when both are
    // toggled on, or when one is on and either of the two is hovered, so they read as one group.
    // In the split layout the buttons sit apart and never link. The theme's transition-duration
    // eases the shape change; toggling only swaps a class, so no size or layout ever changes
    _syncToggleShape() {
        if (this._destroyed || !this._settings)
            return;
        const stacked = this._settings.get_string('controls-layout') !== 'split';
        const shuffleOn = this._shuffleButton.visible && this._shuffle;
        const loopOn = this._loopButton.visible && this._loopStatus !== 'None';
        // Linked only when both are on, or when the OFF one is the hovered one — hovering the
        // single active toggle keeps both pills fully round
        const linked = stacked
            && ((shuffleOn && loopOn)
                || (shuffleOn && !loopOn && this._loopButton.hover)
                || (loopOn && !shuffleOn && this._shuffleButton.hover));
        for (const [button, cls] of [[this._shuffleButton, 'di-btn-linked-top'], [this._loopButton, 'di-btn-linked-bottom']]) {
            if (linked)
                button.add_style_class_name(cls);
            else
                button.remove_style_class_name(cls);
        }
    }

    // The shuffle and loop buttons sit one on each side of the playback buttons, or gathered
    // in a vertical stack on the chosen side. Rearranges the row in place, so a live layout
    // change never rebuilds the buttons or loses their state.
    _layoutControls() {
        if (this._destroyed)
            return;
        const mode = this._settings.get_string('controls-layout');
        const stacked = mode !== 'split';
        const stack = this._toggleStack;
        const controls = this.controlsActor;
        // Move the toggles in or out of the stack; inside it shuffle stays above loop, matching
        // their left-to-right order in the split layout
        for (const button of [this._shuffleButton, this._loopButton]) {
            const inStack = button.get_parent() === stack;
            if (stacked === inStack)
                continue;
            button.get_parent()?.remove_child(button);
            if (stacked)
                stack.add_child(button);
        }
        const order = stacked
            ? (mode === 'left'
                ? [stack, this._prevButton, this._playButton, this._nextButton]
                : [this._prevButton, this._playButton, this._nextButton, stack])
            : [this._shuffleButton, this._prevButton, this._playButton, this._nextButton, this._loopButton];
        for (let i = 0; i < order.length; i++) {
            const actor = order[i];
            if (actor.get_parent() === controls && controls.get_child_at_index(i) === actor)
                continue;
            actor.get_parent()?.remove_child(actor);
            controls.insert_child_at_index(actor, i);
        }
        // The 2px gap to the neighbours comes from the stack's own margin when stacked, and from
        // each button's margin in the split layout; the pair inside the stack keeps the same rhythm
        for (const [button, cls] of [[this._shuffleButton, 'di-btn-shuffle'], [this._loopButton, 'di-btn-loop']]) {
            if (stacked)
                button.remove_style_class_name(cls);
            else
                button.add_style_class_name(cls);
        }
        stack.remove_style_class_name('di-stack-left');
        stack.remove_style_class_name('di-stack-right');
        if (stacked) {
            stack.add_style_class_name(mode === 'left' ? 'di-stack-left' : 'di-stack-right');
        } else if (stack.get_parent()) {
            stack.get_parent().remove_child(stack);
        }
    }

    _setProperty(name, value) {
        this._player?._playerProxy?.call('org.freedesktop.DBus.Properties.Set',
            new GLib.Variant('(ssv)', ['org.mpris.MediaPlayer2.Player', name, value]),
            Gio.DBusCallFlags.NONE, -1, null, null);
    }

    _toggleShuffle() {
        this._shuffle = !this._shuffle;
        this._syncControls();
        this._setProperty('Shuffle', new GLib.Variant('b', this._shuffle));
    }

    _toggleLoop() {
        // Cycles no loop → playlist → track → no loop, matching the button's icon order
        this._loopStatus = { None: 'Playlist', Playlist: 'Track', Track: 'None' }[this._loopStatus] ?? 'Playlist';
        this._syncControls();
        this._setProperty('LoopStatus', new GLib.Variant('s', this._loopStatus));
    }

    _applySeekFill() {
        if (this._destroyed)
            return;
        const level = this._lengthUs > 0 ? this._positionUs / this._lengthUs : 0;
        // Never fight the pointer: while dragging, the fill follows onDrag only
        if (this._seekSlider.dragging) {
            console.log(`dynamic-island[slider]: seek fill SKIPPED while dragging level=${level.toFixed(3)}`); // diagnostic (slider)
            return;
        }
        console.log(`dynamic-island[slider]: seek fill level=${level.toFixed(3)} pos=${this._positionUs} len=${this._lengthUs}`); // diagnostic (slider)
        this._seekSlider.setValue(level);
    }

    // Like the volume control, the fill must only be applied once the new allocation is known
    _scheduleSeekFill() {
        if (this._destroyed || this._seekFillIdleId || this._seekSlider.dragging)
            return;
        this._seekFillIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._seekFillIdleId = 0;
            this._applySeekFill();
            return GLib.SOURCE_REMOVE;
        });
    }

    _updateSeekLabels() {
        const elapsed = this._formatTime(this._positionUs);
        const total = this._formatTime(this._lengthUs);
        if (this._seekElapsedLabel.text !== elapsed)
            this._seekElapsedLabel.text = elapsed;
        if (this._seekTotalLabel.text !== total)
            this._seekTotalLabel.text = total;
    }

    _formatTime(us) {
        const total = Math.max(0, Math.round(us / 1_000_000));
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        const two = n => String(n).padStart(2, '0');
        return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
    }

    _commitSeek() {
        this._positionUs = Math.round(this._seekLevel * this._lengthUs);
        // Players lag behind a seek: ignore the stale Position reads that arrive in the next
        // moment, they would snap the bar back to the pre-seek value
        this._seekGraceUntil = GLib.get_monotonic_time() + 1_500_000;
        console.log(`dynamic-island[slider]: commit seek level=${this._seekLevel.toFixed(3)} pos=${this._positionUs}`); // diagnostic (slider)
        this._applySeekFill();
        this._updateSeekLabels();
        const proxy = this._player?._playerProxy;
        if (!proxy || !this._trackId || this._lengthUs <= 0)
            return;
        proxy.call('org.mpris.MediaPlayer2.Player.SetPosition',
            new GLib.Variant('(ox)', [this._trackId, this._positionUs]),
            Gio.DBusCallFlags.NONE, -1, null, null);
    }

    // Players rarely signal position changes, so the position is read on demand
    _refreshPosition() {
        const proxy = this._player?._playerProxy;
        if (!proxy || !this._canSeek || this._seekSlider.dragging)
            return;
        proxy.call('org.freedesktop.DBus.Properties.Get',
            new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'Position']),
            Gio.DBusCallFlags.NONE, -1, null, (p, res) => {
                try {
                    const [value] = p.call_finish(res).deepUnpack();
                    if (this._destroyed || this._seekSlider.dragging)
                        return;
                    if (GLib.get_monotonic_time() < this._seekGraceUntil) {
                        console.log(`dynamic-island[slider]: stale position IGNORED pos=${value.get_int64()}`); // diagnostic (slider)
                        return;
                    }
                    this._positionUs = value.get_int64();
                    this._applySeekFill();
                    this._updateSeekLabels();
                } catch {
                    // The player may vanish between the call and the reply
                }
            });
    }

    // Follows the playback position with a one-second timer while the seekbar is visible
    syncSeekTimer() {
        if (this._destroyed)
            return;
        const wanted = this.seekable && this._playing && this.seekActor.visible;
        if (wanted && !this._seekTimerId) {
            this._seekTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                this._refreshPosition();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!wanted && this._seekTimerId) {
            GLib.source_remove(this._seekTimerId);
            this._seekTimerId = 0;
        }
    }

    // Vinyl mode: the cover turns while playing and stops where it is when paused
    syncSpin() {
        if (this._destroyed)
            return;
        const enabled = this._settings.get_boolean('art-spin');
        const spin = enabled && this._playing;
        if (spin === !!this.artActor.get_transition('di-spin'))
            return;
        if (spin) {
            // Plain transition, not ease(): ease() keeps the shell in "busy" mode for as long as it runs
            const angle = this.artActor.rotation_angle_z % 360;
            const transition = new Clutter.PropertyTransition({
                property_name: 'rotation-angle-z',
                duration: 8000,
                repeat_count: -1,
                progress_mode: Clutter.AnimationMode.LINEAR,
            });
            transition.set_from(angle);
            transition.set_to(angle + 360);
            this.artActor.add_transition('di-spin', transition);
        } else {
            this.artActor.remove_transition('di-spin');
            if (!enabled)
                this.artActor.rotation_angle_z = 0;
        }
    }

    applyGeometry(geometry) {
        if (this._destroyed)
            return;
        this.textActor.style = `max-width: ${this._settings.get_int('text-width')}px;`;
        const artSize = Math.round(geometry.artSize);
        this.artActor.set_size(artSize, artSize);
        this._lastArtRadius = geometry.artRadius;
        this.applyArtStyle();
    }

    applyArtStyle() {
        if (this._destroyed)
            return;
        const radiusPx = `${Math.max(0, Math.round(this._lastArtRadius))}px`;
        const border = ART_BORDER[this._settings.get_string('art-border')]?.(this._settings);
        this.artActor.style = `${this._artBackground} border-radius: ${radiusPx};` + (border ? ` border: ${border};` : '');
    }

    _swapTrack(player) {
        const apply = () => {
            if (this._destroyed)
                return;
            this._callbacks.onMorph(() => {
                this._title.text = player.trackTitle;
                this.artistActor.text = player.trackArtists.join(', ');
                this._setArt(player.trackCoverUrl);
            });
        };
        if (!this._callbacks.isShown() || !this.textActor.visible) {
            apply();
            return;
        }

        // Old track slides up and fades, new one slides in from below
        this.textActor.ease({
            opacity: 0,
            translation_y: -8,
            duration: 160,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                if (this._destroyed)
                    return;
                apply();
                this.textActor.translation_y = 8;
                this.textActor.ease({ opacity: 255, translation_y: 0, duration: 380, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
            },
        });
        this.artActor.ease({
            scale_x: 0.6,
            scale_y: 0.6,
            opacity: 0,
            duration: 160,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                if (this._destroyed)
                    return;
                this.artActor.ease({ opacity: 255, duration: 220, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
                this.artActor.ease({ scale_x: 1, scale_y: 1, duration: 420, mode: Clutter.AnimationMode.EASE_OUT_BACK });
            },
        });
    }

    _setArt(url) {
        // Whatever is still running for the previous track must not overwrite this one's cover
        this._artCancellable.cancel();
        const cancellable = this._artCancellable = new Gio.Cancellable();
        if (url.startsWith('file://')) {
            this._setArtFile(Gio.File.new_for_uri(url), cancellable);
            return;
        }
        if (!url.startsWith('http')) {
            this._setArtBackground(null);
            return;
        }
        // St can't load remote images, so https covers (Spotify) are downloaded to a cache first
        const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'dynamic-island']);
        GLib.mkdir_with_parents(dir, 0o755);
        const dest = Gio.File.new_for_path(`${dir}/${GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, url, -1)}`);
        if (dest.query_exists(null)) {
            this._setArtFile(dest, cancellable);
            return;
        }
        // Through a temp name so an interrupted download never passes for a cached cover
        const part = Gio.File.new_for_path(`${dest.get_path()}.part`);
        // shortcut: size is only checked after the download, cancel from a progress callback if huge covers show up
        Gio.File.new_for_uri(url).copy_async(part, Gio.FileCopyFlags.OVERWRITE, GLib.PRIORITY_DEFAULT,
            cancellable, null, (file, res) => {
                try {
                    file.copy_finish(res);
                    part.move(dest, Gio.FileCopyFlags.OVERWRITE, null, null);
                } catch (e) {
                    if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`dynamic-island: cover download failed: ${e.message}`);
                    return;
                }
                if (!cancellable.is_cancelled() && !this._destroyed)
                    this._setArtFile(dest, cancellable);
            });
    }

    // St loads background images synchronously in the compositor and the path comes from another app:
    // /dev/zero, a FIFO or a huge file would freeze the whole session, so only small regular files get through.
    // get_uri() also percent-encodes the quotes that could break out of the url("...") in the style.
    _setArtFile(file, cancellable) {
        file.query_info_async('standard::type,standard::size', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT,
            cancellable, (f, res) => {
                let uri = null;
                try {
                    const info = f.query_info_finish(res);
                    if (info.get_file_type() === Gio.FileType.REGULAR && info.get_size() <= ART_MAX_BYTES)
                        uri = f.get_uri();
                } catch (e) {
                    if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        return;
                }
                if (!cancellable.is_cancelled() && !this._destroyed)
                    this._setArtBackground(uri);
            });
    }

    _setArtBackground(uri) {
        if (this._destroyed)
            return;
        this._artBackground = uri ? `background-image: url("${uri}");` : '';
        this.applyArtStyle();
    }

    destroy() {
        this._destroyed = true;
        this._shuffleButton.disconnectObject(this);
        this._loopButton.disconnectObject(this);
        this._artCancellable.cancel();
        this.artActor.remove_transition('di-spin');
        if (this._seekTimerId) {
            GLib.source_remove(this._seekTimerId);
            this._seekTimerId = 0;
        }
        if (this._seekFillIdleId) {
            GLib.source_remove(this._seekFillIdleId);
            this._seekFillIdleId = 0;
        }
        this._seekProxy?.disconnectObject(this);
        this._seekProxy = null;
        this._seekSlider.destroy();
        this._player = null;
        this._settings = null;
        this._callbacks = null;
    }
}
