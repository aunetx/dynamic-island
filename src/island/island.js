import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { HoverController } from './hoverController.js';
import { buildLayouts, easeOutExpo, lerp } from './layout.js';
import { MediaView } from '../media/mediaView.js';
import { Positioner } from './positioner.js';
import { Visualizer } from '../media/visualizer.js';
import { VolumeControl } from '../media/volumeControl.js';

const EQ_MAX_HEIGHT = 18;

// Temporary diagnostics: identifies each island instance in the session log
let instanceCounter = 0;

export const Island = GObject.registerClass(
    class Island extends St.BoxLayout {
        _init(settings) {
            super._init({
                style_class: 'di-island',
                reactive: true,
                track_hover: true,
                visible: false,
                clip_to_allocation: true,
                pivot_point: new Graphene.Point({ x: 0.5, y: 0.5 }),
            });
            this.layout_manager.orientation = Clutter.Orientation.VERTICAL;
            this._settings = settings;
            this._destroyed = false;
            this._dbgId = ++instanceCounter;
            this._expanded = false;
            this._shown = false;
            this._timeline = null;
            this._layouts = buildLayouts(settings);
            this._layout = this._layouts.rest;
            this._geometry = this._layout;
            // Offset between the pill's centre and the notch gap (see _stateShift), carried through morphs
            this._anchorShift = 0;
            this._inMorph = false;
            this._hideProto = null;
            this._hideHookPending = false;
            this._holder = null;
            this._mediaSource = null;
            this._panelHeight = Main.panel.height;

            this._grabActor = new Clutter.Actor({ width: 0, height: 0, reactive: true });
            Main.uiGroup.add_child(this._grabActor);

            this._topRow = new St.BoxLayout({ x_expand: true, y_align: Clutter.ActorAlign.CENTER });
            this.add_child(this._topRow);

            this._positioner = new Positioner(this, settings, {
                isMorphing: () => !!this._timeline || this._inMorph,
                getAnchorShift: () => this._anchorShift,
                // Gap centre from island's left edge, from the layout state instead of the notch's
                // laid-out x: the notch is hidden while expanded, so its allocated x goes stale
                isExpanded: () => this._expanded,
                getGapCenter: () => {
                    const pad = this._geometry.padding;
                    const art = this._media.artActor.visible ? this._geometry.artSize + this._geometry.spacing : 0;
                    return pad[3] + art + this._positioner.notchActor.width / 2;
                },
                isShown: () => this._shown,
                onHover: () => this._hover.onHover(),
                onBeforeReplace: () => {
                    this._timeline?.stop();
                    this._timeline = null;
                },
                onAfterReplace: () => this._refresh(),
            });

            this._media = new MediaView(settings, {
                grabActor: this._grabActor,
                isShown: () => this._shown,
                isExpanded: () => this._expanded,
                onMorph: change => this._morph(change),
                peekNextSource: () => this._mediaSource?.peekNextSource() ?? null,
                onSwitchPlayer: () => this._mediaSource?.cyclePlayer(),
            });

            this._visualizer = new Visualizer(settings);

            this._volume = new VolumeControl(this._grabActor, {
                onDragEnd: () => {
                    if (!this._hover.isPointerInside()) {
                        this._hover.cancelHoverTimer();
                        this._setExpanded(false);
                    }
                },
            });

            this._hover = new HoverController(this, settings, {
                isExpanded: () => this._expanded,
                isBusy: () => this._volume.isDragging,
                canExpand: () => this._canExpand(),
                onSetExpanded: expanded => this._setExpanded(expanded),
            });

            // Assemble top row in exact visual order (notch sits between track text and visualizer)
            this._topRow.add_child(this._media.artActor);
            this._topRow.add_child(this._media.textActor);
            this._topRow.add_child(this._positioner.notchActor);
            this._topRow.add_child(this._visualizer.actor);
            this._topRow.add_child(this._media.controlsActor);

            this.add_child(this._media.seekActor);
            this.add_child(this._volume.actor);

            this._updateControlLabels();

            this._positioner.place();
            this._applyGeometry(this._compact());
            this._volume.init();

            this.connect('notify::hover', () => this._hover.onHover());
            // A morph cut short by hiding the island would freeze its timeline (it cannot advance
            // while unmapped) and keep the positioner in its morphing mode forever
            this.connect('notify::mapped', () => {
                if (!this.mapped && this._timeline) {
                    console.log('dynamic-island: stopped a morph timeline frozen by the island being unmapped');
                    this._timeline.stop();
                    this._timeline = null;
                }
            });
            this.connect('destroy', () => this._onDestroy());
            // Only matters when the rest height is 0 (follow the top bar): rebuild layouts when its height changes
            Main.panel.connectObject('notify::height', () => {
                if (Main.panel.height === this._panelHeight)
                    return;
                this._panelHeight = Main.panel.height;
                this._updateLayouts();
            }, this);
            settings.connectObject(
                'changed::always-visible', () => this._refresh(),
                'changed::idle-expand-volume', () => this._refresh(),
                'changed::show-volume-slider', () => this._refresh(),
                'changed::show-seekbar', () => this._refresh(),
                'changed::show-shuffle', () => this._media.syncControls(),
                'changed::show-loop', () => this._media.syncControls(),
                'changed::eq-style', () => {
                    this._visualizer.syncStyle();
                    this._refresh();
                },
                'changed::rest-height', () => this._updateLayouts(),
                'changed::rest-width', () => this._updateLayouts(),
                'changed::rest-notch', () => this._updateLayouts(),
                'changed::clock-margin', () => this._positioner.scheduleReposition(),
                'changed::art-size', () => this._updateLayouts(),
                'changed::art-size-expanded', () => this._updateLayouts(),
                'changed::art-shape', () => this._updateLayouts(),
                'changed::art-border', () => this._applyGeometry(this._geometry),
                'changed::art-compact', () => this._refresh(),
                'changed::art-spin', () => this._media.syncSpin(),
                'changed::text-width', () => this._refresh(),
                'changed::accent-color', () => {
                    this._visualizer.syncAccent();
                    this._applyGeometry(this._geometry);
                },
                'changed', () => this._positioner.scheduleReposition(),
                this
            );
            this._holdPanel();

            // Temporary marker, so a session log confirms this diagnostic build is the one running
            console.log('dynamic-island: diagnostic build (reposition logging) started');
        }

        _onDestroy() {
            this._destroyed = true;
            this._unpatchHideTopBar();
            Main.panel.disconnectObject(this);
            this._settings.disconnectObject(this);
            global.display.disconnectObject(this);
            this._timeline?.stop();
            this._timeline = null;

            this._hover.destroy();
            this._volume.destroy();
            this._visualizer.destroy();
            this._media.destroy();
            this._positioner.destroy();

            if (this._grabActor) {
                this._grabActor.destroy();
                this._grabActor = null;
            }
        }

        // The slot is our parent: destroying it from the destroy handler makes Clutter destroy us twice and abort the shell
        destroy() {
            const slot = this._positioner?.detachSlot();
            super.destroy();
            slot?.destroy();
        }

        // source is the app playing: {name, icon}
        setMediaSource(source) {
            this._mediaSource = source;
        }

        setPlayer(player, source) {
            if (this._destroyed)
                return;
            this._media.setPlayer(player, source);
            this._refresh();
            this._media.syncSpin();
            this._visualizer.setPlaying(this._media.playing);
        }

        vfunc_button_press_event(event) {
            if (this._destroyed || this._volume.isDragging || event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            // Clutter 18 (GNOME 50+) returns null from event.get_source(), so fall back to stage picking
            const source = event.get_source?.()
                ?? global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
            for (let src = source; src && src !== this; src = src.get_parent()) {
                if (src === this._volume.actor || src === this._media.seekActor ||
                    src === this._media.controlsActor || src === this._media.sourceActor || src instanceof St.Button)
                    return Clutter.EVENT_PROPAGATE;
            }
            this._runSingleClickAction();
            return Clutter.EVENT_STOP;
        }

        // Hide Top Bar keeps its manager in a module-level variable we can't reach, so we wrap the class's
        // _isHovering (its "pointer is on the panel" test) instead: the island then counts as part of the panel.
        _holdPanel() {
            if (!this._hideProto && !this._hideHookPending && !this._destroyed)
                this._hookHideTopBar();
        }

        async _hookHideTopBar() {
            const manager = Main.extensionManager;
            const uuid = manager.getUuids().find(u => u.includes('hidetopbar'));
            const dir = uuid ? manager.lookup(uuid)?.dir : null;
            if (!dir)
                return;
            this._hideHookPending = true;
            try {
                // Same URL the shell used, so this is the module instance the running extension uses
                const mod = await import(`${dir.get_uri()}/panelVisibilityManager.js`);
                const proto = mod.PanelVisibilityManager?.prototype;
                if (this._destroyed || !proto?._isHovering)
                    return;
                if (!proto._diHolders) {
                    const original = proto._isHovering;
                    const holders = new Set();
                    proto._diOriginal = original;
                    proto._diHolders = holders;
                    proto._isHovering = function (x, y) {
                        return original.call(this, x, y) || [...holders].some(h => h(x, y));
                    };
                }
                this._holder = (x, y) => !this._destroyed && this._hover.isPointInside(x, y);
                proto._diHolders.add(this._holder);
                this._hideProto = proto;
                console.log('dynamic-island: hooked Hide Top Bar');
            } catch (e) {
                console.warn(`dynamic-island: could not hook Hide Top Bar: ${e.message}`);
            } finally {
                this._hideHookPending = false;
            }
        }

        _unpatchHideTopBar() {
            const proto = this._hideProto;
            if (!proto)
                return;
            proto._diHolders?.delete(this._holder);
            if (proto._diHolders && proto._diHolders.size === 0) {
                proto._isHovering = proto._diOriginal;
                delete proto._diOriginal;
                delete proto._diHolders;
            }
            this._hideProto = null;
            this._holder = null;
        }

        _updateControlLabels() {
            this._media.updateLabels();
            this._volume.updateLabels();
        }

        _isIdle() {
            return !this._media.hasMusic && this._settings.get_boolean('always-visible');
        }

        // The island can grow a details view when music is playing, or when the always-visible
        // pill is allowed to expand into the volume slider
        _canExpand() {
            return this._media.hasMusic ||
                (this._isIdle() && this._settings.get_boolean('idle-expand-volume'));
        }

        _compact() {
            const base = this._layouts.rest;
            if (this._isIdle()) {
                const pad = base.padding;
                const side = Math.max(6, pad[1]);
                return { ...base, padding: [pad[0], side, pad[2], side] };
            }
            return base;
        }

        // Notch mode with music: how far the notch gap sits from the pill's centre. At rest the pill is
        // placed by its gap, while morphing by its centre; carrying this offset through the morph avoids a jump.
        _stateShift(layout) {
            if (layout.expanded || !this._positioner.isNotch || !this._media.hasMusic)
                return 0;
            const art = this._settings.get_boolean('art-compact');
            const [, eqW] = this._visualizer.actor.get_preferred_width(-1);
            const left = layout.padding[3] + (art ? layout.artSize + layout.spacing : 0);
            const right = layout.spacing + eqW + layout.padding[1];
            return (left - right) / 2;
        }

        _expandedGeometry() {
            const expanded = this._layouts.expanded;
            // The expanded island hangs below the top edge like the macOS notch: square top, round bottom
            const padding = [...expanded.padding];
            padding[0] += Main.panel.height;
            return { ...expanded, padding, topRadius: 0 };
        }

        _updateLayouts() {
            this._layouts = buildLayouts(this._settings);
            this._refresh();
        }

        _runSingleClickAction() {
            // First click opens the details; a second click raises the player
            if (!this._expanded && this._canExpand() && this._settings.get_string('expand-on') !== 'hover') {
                this._setExpanded(true);
                return;
            }
            this._media.raisePlayer();
        }

        // Shows/hides each part for the current state, springing the island to its new size
        _refresh() {
            if (this._destroyed)
                return;
            const hasMusic = this._media.hasMusic;
            const alwaysVisible = this._settings.get_boolean('always-visible');
            const showVolumeSlider = this._settings.get_boolean('show-volume-slider');
            const idleVolume = this._settings.get_boolean('idle-expand-volume');

            this._morph(() => {
                const expandedMusic = hasMusic && this._expanded;
                const expandedIdle = !hasMusic && alwaysVisible && idleVolume && this._expanded;
                const expanded = expandedMusic || expandedIdle;
                const notch = this._positioner.isNotch && !expanded;
                // When only the volume slider shows, an empty top row would push it down with its spacing

                this._media.artActor.visible = hasMusic && (expandedMusic || this._settings.get_boolean('art-compact'));
                this._media.textActor.visible = hasMusic && !notch;
                this._positioner.notchActor.visible = notch;
                this._media.artistActor.visible = expandedMusic;
                this._media.sourceActor.visible = expandedMusic && this._media.hasSourceName;
                this._media.controlsActor.visible = expandedMusic;
                this._volume.actor.visible = (expandedMusic && showVolumeSlider) || expandedIdle;
                this._media.seekActor.visible = expandedMusic && this._media.seekable;
                this._visualizer.actor.visible = hasMusic && !expandedMusic;
                this._topRow.visible = !expandedIdle;
                this._media.syncSwitchHint();
            });

            if (this._volume.actor.visible)
                this._volume.scheduleFillSync();
            this._media.syncSeekTimer();
            this._setShown(hasMusic || alwaysVisible);
        }

        _setShown(shown) {
            if (shown === this._shown)
                return;
            this._shown = shown;
            console.log(`dynamic-island[i${this._dbgId}]: shown=${shown} music=${this._media.hasMusic} expanded=${this._expanded} mapped=${this.mapped}`);
            this.remove_all_transitions();
            if (shown) {
                // Compute target position before showing so the entrance animation starts in place without jumping
                this._positioner.reposition();
                this.show();
                this.set({ opacity: 0, scale_x: 0.6, scale_y: 0.6 });
                // Keep opacity on a non-overshooting curve: EASE_OUT_BACK overshoots >1.0 and wraps uchar opacity past 255
                this.ease({ opacity: 255, duration: 220, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
                this.ease({ scale_x: 1, scale_y: 1, duration: 420, mode: Clutter.AnimationMode.EASE_OUT_BACK });
            } else {
                this.ease({
                    opacity: 0,
                    scale_x: 0.6,
                    scale_y: 0.6,
                    duration: 200,
                    mode: Clutter.AnimationMode.EASE_IN_QUAD,
                    onComplete: () => {
                        if (!this._destroyed && !this._shown)
                            this.hide();
                    },
                });
            }
        }

        _setExpanded(expanded) {
            if (this._destroyed || expanded === this._expanded)
                return;
            this._expanded = expanded;
            console.log(`dynamic-island[i${this._dbgId}]: expanded=${expanded} music=${this._media.hasMusic}`);
            if (expanded) {
                this._holdPanel();
                this._hover.startOutsideWatch();
            } else {
                this._hover.cancelHoverTimer();
                this._hover.stopOutsideWatch();
            }
            this._refresh();
            for (const actor of [
                this._media.sourceActor,
                this._media.artistActor,
                this._media.controlsActor,
                this._visualizer.actor,
                this._volume.actor,
                this._media.seekActor,
            ]) {
                actor.remove_all_transitions();
                actor.opacity = 255;
            }
            // Cover (when hidden at rest) and title (when it sat behind the notch) appear from nothing: fade
            // only their opacity, never remove_all_transitions() on the cover (that would kill the vinyl spin)
            const appearing = [];
            if (expanded && this._media.hasMusic) {
                if (!this._settings.get_boolean('art-compact'))
                    appearing.push(this._media.artActor);
                if (this._positioner.isNotch)
                    appearing.push(this._media.textActor);
            }
            const fadeTargets = this._media.hasMusic
                ? (expanded
                    ? [this._media.sourceActor, this._media.artistActor, this._media.controlsActor, this._volume.actor, this._media.seekActor, ...appearing]
                    : [this._visualizer.actor])
                : (expanded ? [this._volume.actor] : []);
            for (const actor of fadeTargets) {
                if (actor.visible) {
                    actor.opacity = 0;
                    actor.ease({ opacity: 255, duration: 200, delay: 60, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
                }
            }
        }

        // While true, the positioner aligns by the pill's centre plus the carried offset instead of by the gap
        _morph(change) {
            this._inMorph = true;
            try {
                this._morphInner(change);
            } finally {
                this._inMorph = false;
            }
        }

        // Applies a layout change, then smoothly animates size, corners, padding and cover to the new state.
        // Animated per frame and rounded to whole pixels so text and icons stay sharp while moving.
        _morphInner(change) {
            const [fromWidth, fromHeight] = this.get_size();
            const from = this._geometry;
            const fromLayout = this._layout;
            const shiftFrom = this._anchorShift;
            this._timeline?.stop();
            this._timeline = null;

            this.set_size(-1, -1);
            change();
            const canExpand = this._canExpand();
            this._layout = this._expanded && canExpand ? this._expandedGeometry() : this._compact();
            const to = this._layout;
            const shiftTo = this._stateShift(to);
            this._anchorShift = shiftTo;
            this._applyGeometry(to);
            if (!this.get_stage()) {
                console.log(`dynamic-island[i${this._dbgId}]: morph skipped (island not on stage)`);
                return;
            }
            const [, toWidth] = this.get_preferred_width(-1);
            if (!this._shown || !fromWidth || !this.mapped) {
                console.log(`dynamic-island[i${this._dbgId}]: morph skipped (shown=${this._shown} fromWidth=${fromWidth} mapped=${this.mapped})`);
                return;
            }

            const [, toHeight] = this.get_preferred_height(toWidth);
            if (toWidth === fromWidth && toHeight === fromHeight && to === fromLayout) {
                console.log(`dynamic-island[i${this._dbgId}]: morph skipped (no size change)`);
                return;
            }
            console.log(`dynamic-island[i${this._dbgId}]: morph ${fromWidth}x${fromHeight} -> ${toWidth}x${toHeight} expanded=${this._expanded} music=${this._media.hasMusic}`);
            this._anchorShift = shiftFrom;
            this._applyGeometry(from, fromWidth, fromHeight);

            const duration = 340;
            const timeline = new Clutter.Timeline({ actor: this, duration });
            timeline.connect('new-frame', () => {
                const p = easeOutExpo(timeline.get_elapsed_time() / duration);
                this._anchorShift = lerp(shiftFrom, shiftTo, p);
                this._applyGeometry({
                    radius: lerp(from.radius, to.radius, p),
                    topRadius: lerp(from.topRadius ?? from.radius, to.topRadius ?? to.radius, p),
                    padding: from.padding.map((v, i) => lerp(v, to.padding[i], p)),
                    spacing: lerp(from.spacing, to.spacing, p),
                    artSize: lerp(from.artSize, to.artSize, p),
                    // Interpolate the radius ratio instead of the absolute radius, so the cover's
                    // shape morphs in step with its size instead of flipping in the first frames
                    artRadius: lerp(from.artRadius / from.artSize, to.artRadius / to.artSize, p)
                        * lerp(from.artSize, to.artSize, p),
                }, lerp(fromWidth, toWidth, p), lerp(fromHeight, toHeight, p));
            });
            timeline.connect('stopped', (_t, finished) => {
                if (!finished || this._destroyed)
                    return;
                console.log(`dynamic-island[i${this._dbgId}]: morph finished at ${toWidth}x${toHeight}`);
                this._anchorShift = shiftTo;
                this._applyGeometry(to);
                this.set_size(-1, -1);
                this._timeline = null;
                this._positioner.scheduleReposition();
                if (this._volume.actor.visible)
                    this._volume.scheduleFillSync();
            });
            this._timeline = timeline;
            timeline.start();
        }

        _applyGeometry(geometry, width, height) {
            this._geometry = geometry;
            const px = v => `${Math.max(0, Math.round(v))}px`;
            const top = px(geometry.topRadius ?? geometry.radius);
            const bottom = px(geometry.radius);
            // Width 0 = size to content
            const minWidth = this._settings.get_int('rest-width');
            this._topRow.style = `spacing: ${px(geometry.spacing)};`;
            this.style = `border-radius: ${top} ${top} ${bottom} ${bottom}; padding: ${geometry.padding.map(px).join(' ')};` +
                ` spacing: ${this._volume.actor.visible || this._media.seekActor.visible ? '10px' : '0px'};` + (minWidth > 0 ? ` min-width: ${minWidth}px;` : '');
            this._media.applyGeometry(geometry);
            // The visualizer can't be taller than the cover, otherwise it would force the pill taller
            this._visualizer.actor.height = Math.max(6, Math.min(EQ_MAX_HEIGHT, Math.round(geometry.artSize)));
            const artSize = Math.round(geometry.artSize);
            this._positioner.notchActor.height = artSize;
            if (width !== undefined) {
                const rw = Math.round(width);
                const rh = Math.round(height);
                this.set_size(rw, rh);
                this._positioner.repositionForSize(rw, rh);
            }
        }
    });
