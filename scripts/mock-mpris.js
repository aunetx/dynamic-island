#!/usr/bin/env -S gjs -m
// Fake MPRIS player. Usage: mock-mpris.js [NAME] [paused]
// Start several with different names to test cycling between sources.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import system from 'system';

const ARGS = system.programArgs;
const NAME = ARGS.length > 0 ? ARGS[0] : 'Mock';
const PAUSED = ARGS.slice(1).includes('paused');
const BUS_NAME = 'org.mpris.MediaPlayer2.mock_' + NAME.toLowerCase().replace(/[^a-z0-9]/g, '_');
const PATH = '/org/mpris/MediaPlayer2';
const ROOT = 'org.mpris.MediaPlayer2';
const PLAYER = ROOT + '.Player';
const TRACKS = Array.from({length: 3}, (_, i) => [`${NAME} Track ${i + 1}`, `${NAME} Artist`]);

const XML = `<node>
  <interface name="${ROOT}">
    <method name="Raise"/><method name="Quit"/>
    <property name="CanQuit" type="b" access="read"/>
    <property name="CanRaise" type="b" access="read"/>
    <property name="HasTrackList" type="b" access="read"/>
    <property name="Identity" type="s" access="read"/>
  </interface>
  <interface name="${PLAYER}">
    <method name="Next"/><method name="Previous"/><method name="Pause"/>
    <method name="PlayPause"/><method name="Stop"/><method name="Play"/>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="Position" type="x" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="CanControl" type="b" access="read"/>
  </interface>
</node>`;

const state = {status: PAUSED ? 'Paused' : 'Playing', track: 0};
const flag = v => GLib.Variant.new_boolean(v);


function metadata() {
    const [title, artist] = TRACKS[state.track];
    return new GLib.Variant('a{sv}', {
        'mpris:trackid': new GLib.Variant('o', `/mock/track/${state.track}`),
        'mpris:length': new GLib.Variant('x', 180000000),
        'xesam:title': new GLib.Variant('s', title),
        'xesam:artist': new GLib.Variant('as', [artist]),
        'xesam:album': new GLib.Variant('s', 'Mock Album'),
        // 'mpris:artUrl': new GLib.Variant('s', 'file:///path/to/cover.png'),
    });
}


function getProperty(conn, sender, path, iface, prop) {
    if (iface === ROOT) {
        return {
            CanQuit: flag(false), CanRaise: flag(false), HasTrackList: flag(false),
            Identity: new GLib.Variant('s', NAME),
        }[prop];
    }
    return {
        PlaybackStatus: new GLib.Variant('s', state.status),
        Metadata: metadata(),
        Position: new GLib.Variant('x', 0),
        CanGoNext: flag(true), CanGoPrevious: flag(true), CanPlay: flag(true),
        CanPause: flag(true), CanSeek: flag(false), CanControl: flag(true),
    }[prop];
}


function methodCall(conn, sender, path, iface, method, params, invocation) {
    if (method === 'Play') {
        state.status = 'Playing';
    } else if (method === 'Pause') {
        state.status = 'Paused';
    } else if (method === 'PlayPause') {
        state.status = state.status === 'Playing' ? 'Paused' : 'Playing';
    } else if (method === 'Stop') {
        state.status = 'Stopped';
    } else if (method === 'Next') {
        state.track = (state.track + 1) % TRACKS.length;
    } else if (method === 'Previous') {
        state.track = (state.track - 1 + TRACKS.length) % TRACKS.length;
    }
    invocation.return_value(null);
    if (iface === PLAYER) {
        const changed = new GLib.Variant('a{sv}', {
            PlaybackStatus: getProperty(conn, null, PATH, PLAYER, 'PlaybackStatus'),
            Metadata: metadata(),
        });
        conn.emit_signal(null, PATH, 'org.freedesktop.DBus.Properties', 'PropertiesChanged',
            new GLib.Variant('(sa{sv}as)', [PLAYER, changed, []]));
    }
}


function onBusAcquired(conn) {
    for (const info of Gio.DBusNodeInfo.new_for_xml(XML).interfaces) {
        conn.register_object(PATH, info, methodCall, getProperty, null);
    }
}


Gio.bus_own_name(Gio.BusType.SESSION, BUS_NAME, Gio.BusNameOwnerFlags.NONE, onBusAcquired, null, null);
GLib.MainLoop.new(null, null).run();
