import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import {MprisPlayer} from 'resource:///org/gnome/shell/ui/mpris.js';

import {pickPlayer} from './pick.js';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';

const findApp = name => {
    const id = name && Shell.AppSystem.search(name)[0]?.[0];
    return id ? Shell.AppSystem.get_default().lookup_app(id) : null;
};

// Name and icon of the app playing. Browsers don't report their app (no DesktopEntry), so it's looked up by the
// player's name; YouTube is recognized from the track URL when the player sends one.
function sourceOf(player) {
    const identity = player._mprisProxy?.Identity ?? '';
    const app = player.app ?? findApp(identity);
    const url = player._playerProxy?.Metadata?.['xesam:url']?.deepUnpack() ?? '';
    let host = '';
    try {
        host = GLib.Uri.parse(url, GLib.UriFlags.NONE).get_host()?.toLowerCase() ?? '';
    } catch {
        // Browsers do not always expose the tab URL via MPRIS.
    }
    const matches = domain => host === domain || host.endsWith(`.${domain}`);
    const browser = /firefox|librewolf|chrome|chromium|brave|vivaldi|edge|zen browser/i.test(`${identity} ${app?.get_name() ?? ''}`);
    const titleMatches = name => browser && !host && new RegExp(`(?:^|[|–—-]\\s*)${name}$`, 'i').test(player.trackTitle?.trim() ?? '');
    const messenger = matches('messenger.com') ||
        (matches('facebook.com') && /^https?:\/\/[^/]+\/messages(?:[/?#]|$)/i.test(url)) || titleMatches('Messenger');
    const facebook = matches('facebook.com') || matches('fb.com') || titleMatches('Facebook');
    const siteIcon = messenger ? 'messenger' : facebook ? 'facebook' : null;
    const icon = app?.get_icon() ?? 'audio-x-generic-symbolic';
    const artworkIcon = siteIcon
        ? new Gio.FileIcon({file: Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('icons').get_child(`${siteIcon}.svg`)})
        : icon;
    return {
        name: messenger ? 'Messenger' : facebook ? 'Facebook' :
            matches('youtube.com') || matches('youtu.be') ? 'YouTube' : app?.get_name() || identity,
        icon,
        artworkIcon,
    };
}

// Tracks MPRIS media players and shows the active one on the island
export class MediaSource {
    constructor(island) {
        this._island = island;
        this._players = new Map();
        this._current = null;
        this._pinned = null;
        this._island.setMediaSource(this);

        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'ListNames', null, null, Gio.DBusCallFlags.NONE, -1, null, (connection, res) => {
                const [names] = connection.call_finish(res).deepUnpack();
                names.filter(n => n.startsWith(MPRIS_PREFIX)).forEach(n => this._addPlayer(n));
            });
        // arg0 namespace match must not end with '.'
        this._nameOwnerSub = Gio.DBus.session.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus',
            'NameOwnerChanged', '/org/freedesktop/DBus', 'org.mpris.MediaPlayer2',
            Gio.DBusSignalFlags.MATCH_ARG0_NAMESPACE, (connection, sender, path, iface, signal, params) => {
                const [name, oldOwner, newOwner] = params.deepUnpack();
                if (oldOwner)
                    this._removePlayer(name);
                if (newOwner)
                    this._addPlayer(name);
            });
    }

    destroy() {
        Gio.DBus.session.signal_unsubscribe(this._nameOwnerSub);
        for (const entry of this._players.values())
            this._release(entry);
        this._players = null;
        this._current = null;
        this._island.setMediaSource(null);
        this._island = null;
    }

    // The switcher cycles manually through the players; auto-picking resumes when the pinned one
    // stops reporting music or leaves the bus
    cyclePlayer() {
        if (!this._players || this._players.size < 2)
            return;
        const players = [...this._players.values()].map(entry => entry.player);
        const idx = players.indexOf(this._current);
        this._pinned = players[(idx + 1) % players.length] ?? null;
        if (this._pinned)
            this._update();
    }

    // Source of the player the switcher would select, used as its icon hint
    peekNextSource() {
        if (!this._players || this._players.size < 2)
            return null;
        const players = [...this._players.values()].map(entry => entry.player);
        const idx = players.indexOf(this._current);
        const next = players[(idx + 1) % players.length];
        return next ? sourceOf(next) : null;
    }

    _update(changed = null) {
        const players = [...this._players.values()].map(entry => entry.player);
        if (this._pinned && (!players.includes(this._pinned) || !this._pinned.trackTitle || this._pinned.status === 'Stopped'))
            this._pinned = null;
        this._current = this._pinned ?? pickPlayer(players, this._current, changed);
        this._island.setPlayer(this._current, this._current && sourceOf(this._current));
    }

    _release({player, handlerIds}) {
        handlerIds.forEach(id => player.disconnect(id));
        // MprisPlayer has no destroy and these keep it alive, one more copy per lock screen.
        // Not via _close(): it nulls the proxies, which throws in a ready callback still pending.
        player._mprisProxy?.disconnectObject(player);
        player._playerProxy?.disconnectObject(player);
    }

    // The bus is watched directly because GNOME 48 removed MprisPlayer's 'closed' signal
    _removePlayer(busName) {
        const entry = this._players.get(busName);
        if (!entry)
            return;
        this._players.delete(busName);
        this._release(entry);
        if (this._current === entry.player)
            this._current = null;
        this._update();
    }

    _addPlayer(busName) {
        // The ListNames reply can arrive after destroy()
        if (!this._players || this._players.has(busName))
            return;
        const player = new MprisPlayer(busName);
        const handlerIds = [player.connect('changed', () => this._update(player))];
        this._players.set(busName, {player, handlerIds});
    }
}
