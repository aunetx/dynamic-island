# Dynamic Island

A macOS-style dynamic island for GNOME Shell. It sits in the top bar, around the clock, and shows what you're listening to: album art, track info, a music visualizer and playback controls from any MPRIS player (Spotify, Firefox, Chrome, mpv, …). Hover or click the pill to expand it into a full media player.

Supports GNOME Shell 46–50.

> **Note**: this extension is entirely vibecoded. It is a test made for personal use only, and is not intended to be released on extensions.gnome.org.\
**Please**, you can fork it, modify it all you want, but DO NOT release it to extensions.gnome.org or make posts with it. It is really what I consider AI slop and there would be no interest in releasing it without a real understanding of the code; which I don't have because it is an AI experiment.

## Features

- **Media player** — album art, track title and artist, play/pause and track controls, from any MPRIS player
- **Capability-aware controls** — seekbar, volume slider, shuffle and loop buttons appear when the player supports them (each toggleable in the preferences)
- **Player switcher** — hover the player name to preview and jump to another MPRIS player, so a paused music app is one click away after watching a video
- **Always visible** — optionally keep the pill on screen when nothing is playing, with an optional volume slider on hover
- **Notch positioning** — always anchored around the clock, with configurable rest height/width, clock margin and an optional flush, notch-like rest
- **Music visualizer** — six shapes and a configurable accent color, also used by the cover frame
- **Live preferences** — everything applies immediately, with a reset-to-defaults button

## Install

You need `git`, `make`, and GLib's tools (`glib-compile-resources`, `glib-compile-schemas`); gettext (`xgettext`, `msgfmt`, `msgmerge`) for translations.

```bash
git clone https://github.com/aunetx/dynamic-island.git
cd dynamic-island
make user-install
```

Then log out and back in, and enable the extension:

```bash
gnome-extensions enable dynamic-island@aunetx
```

## Development

- `make pack` — build the installable zip
- `make install` — build and install for the current user
- `make test-prefs` — open the preferences of an installed build
- `make test-shell` / `make test-shell-session` — run the extension in a nested GNOME Shell
- `make test-shell-session-mock` — same, with fake MPRIS players (Deezer and Firefox) to test media controls without real players
- `make pot` — regenerate `po/dynamic-island@aunetx.pot` and merge it into the existing translations

## Translations

Translations use standard gettext and follow the session language automatically. Currently available: **English** (source strings), **French** (`po/fr.po`) and **Turkish** (`po/tr.po`).

To add a language, copy `po/dynamic-island@aunetx.pot` to `po/<code>.po` (e.g. `po/de.po`), fill in the header and the `msgstr` values keeping `%s`/`%d` specifiers intact, then rebuild with `make pack`.

## Credits

- [droithim](https://github.com/droithim/linux_dynamic_island) — this extension started from his fork of the original, and he contributed the idle modes, minimalist volume control, positioning and GNOME 50 / Wayland stability fixes
- [basskibo / Bojan Jagetic](https://github.com/basskibo/linux_dynamic_island) — original Dynamic Island extension
