import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export const ART_MAX_BYTES = 10 * 1024 * 1024;
export const SPACING = 12;

export const ART_RADIUS = {
    circle: size => size / 2,
    rounded: size => size / 4,
    square: () => 0,
};

// Minimum gap between the cover and the pill's edge (above, below and left)
const MIN_INSET = 2;

// Resting (in the top bar, around the clock) and expanded layouts from the settings.
// padding is [top, right, bottom, left].
export function buildLayouts(settings) {
    const shape = settings.get_string('art-shape');
    const radius = (size, auto) => (ART_RADIUS[shape] ?? auto)(size);
    const small = settings.get_int('art-size');
    const big = settings.get_int('art-size-expanded');
    const notchRest = settings.get_boolean('rest-notch');

    // Resting island: same gap above, below and left of the cover, pill radius = height / 2,
    // so for a round cover the two curves are concentric. The cover is the rest height minus
    // the two gaps; an art-size smaller than that leaves a bigger gap. A rest height of 0
    // follows the top bar's height.
    const restSetting = settings.get_int('rest-height');
    const restH = Math.round(restSetting > 0 ? restSetting : (Main.panel?.height || 32));
    const inset = Math.max(MIN_INSET, Math.floor((restH - small) / 2));
    const panelArt = restH - 2 * inset;
    const rest = {
        radius: restH / 2,
        padding: [inset, 12, inset, inset],
        spacing: SPACING,
        artSize: panelArt,
        artRadius: radius(panelArt, ART_RADIUS.circle),
    };
    // Notch-like rest: square top corners, flush with the top edge of the screen
    if (notchRest)
        rest.topRadius = 0;

    return {
        rest,
        expanded: { radius: 28, padding: [12, 16, 12, 14], spacing: SPACING, artSize: big, artRadius: radius(big, ART_RADIUS.rounded), expanded: true },
    };
}

export const ART_BORDER = {
    subtle: () => '1px solid rgba(255,255,255,0.3)',
    white: () => '2px solid #fff',
    accent: settings => `2px solid ${settings.get_string('accent-color')}`,
};

export const easeOutExpo = t => t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
export const lerp = (a, b, p) => a + (b - a) * p;

// Resolve icons/ relative to the extension root (one level above this file's directory)
const ICONS = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('icons');
export const loadIcon = name => new Gio.FileIcon({ file: ICONS.get_child(`${name}.svg`) });

export const toGicon = icon => typeof icon === 'string' ? new Gio.ThemedIcon({ name: icon }) : icon;
