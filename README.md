# Dynamic Island

An iOS-style dynamic island for GNOME Shell, built around the clock. It shows what's playing (Spotify, browsers, any MPRIS player) and takes over the system volume and brightness OSDs. Hover or click to expand it into a full media player.

![Compact music island with cover art, track title, and visualizer](docs/screenshots/compact-island.png)
![Dynamic Island attached beneath the GNOME top bar](docs/screenshots/desktop-overview.png)

Supports GNOME Shell 46–50.

## Features

- **Media** — album art, track info, play/pause/next controls and a music visualizer from any MPRIS player
- **System feedback** — charger, screen recording, Bluetooth devices, and download/copy progress shown as toasts and indicators
- **OSD takeover** — keyboard volume and brightness changes appear inside the island instead of the system pop-up
- **Idle modes** — keep a compact pill on screen with a clock, a minimal icon (or a custom SVG/PNG icon), or nothing at all; expandable into a clock and date, battery, Bluetooth and volume panel
- **Positioning** — place it along the screen edges or inside the top bar, drag it aside temporarily, or pin a permanent custom position
- **Preferences** — everything is configurable live, with a reset-to-defaults button

## Install

You need `git`, `make`, GLib's tools (`glib-compile-resources`, `glib-compile-schemas`) and, for translations, gettext (`xgettext`, `msgfmt`, `msgmerge`).

```bash
git clone https://github.com/aunetx/dynamic-island.git
cd dynamic-island
make user-install
```

Then log out and back in, and enable the extension:

```bash
gnome-extensions enable dynamic-island@aunetx
```

Open the preferences with:

```bash
gnome-extensions prefs dynamic-island@aunetx
```

## Development

- `make pack` — build the installable zip
- `make install` — build and install for the current user
- `make test-prefs` — open the preferences of an installed build
- `make test-shell` / `make test-shell-session` — run the extension in a nested GNOME Shell
- `make pot` — regenerate `po/dynamic-island@aunetx.pot` and merge it into the existing translations

## Translations

Translations use standard gettext and follow the session language automatically. Currently available: **English** (source strings) and **Turkish** (`po/tr.po`).

To add a language:

1. Copy `po/dynamic-island@aunetx.pot` to `po/<code>.po` using the language code (e.g. `po/de.po`, or regional `po/pt_BR.po`).
2. Fill in the header (`Language`, `Plural-Forms`, …) and translate the `msgstr` values, keeping format specifiers such as `%s` and `%d` intact.
3. Rebuild with `make pack` — every `po/*.po` file is compiled and bundled automatically.

## Credits

- [basskibo / Bojan Jagetic](https://github.com/basskibo/linux_dynamic_island) — original Dynamic Island extension
- [@droithim](https://github.com/droithim) — idle modes, minimalist volume control, positioning and GNOME 50 / Wayland stability fixes
