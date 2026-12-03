#!/usr/bin/env -S gjs -m
// Fake MPRIS player. Usage: mock-mpris.js [NAME] [paused]
// Supports seek, shuffle and loop. Start several with different names to test cycling between sources.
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
    <method name="Seek"><arg type="x" direction="in"/></method>
    <method name="SetPosition"><arg type="o" direction="in"/><arg type="x" direction="in"/></method>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="LoopStatus" type="s" access="readwrite"/>
    <property name="Shuffle" type="b" access="readwrite"/>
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

const TRACK_LENGTH_US = 180000000;
const state = {
    status: PAUSED ? 'Paused' : 'Playing',
    track: 0,
    position: 0,
    shuffle: false,
    loop: 'None',
    conn: null,
};
const flag = v => GLib.Variant.new_boolean(v);


function metadata() {
    const [title, artist] = TRACKS[state.track];
    return new GLib.Variant('a{sv}', {
        'mpris:trackid': new GLib.Variant('o', `/mock/track/${state.track}`),
        'mpris:length': new GLib.Variant('x', TRACK_LENGTH_US),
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
        LoopStatus: new GLib.Variant('s', state.loop),
        Shuffle: flag(state.shuffle),
        Metadata: metadata(),
        Position: new GLib.Variant('x', Math.round(state.position)),
        CanGoNext: flag(true), CanGoPrevious: flag(true), CanPlay: flag(true),
        CanPause: flag(true), CanSeek: flag(true), CanControl: flag(true),
    }[prop];
}


function setPosition(posUs) {
    state.position = Math.max(0, Math.min(TRACK_LENGTH_US, posUs));
}


function emitChange(props) {
    const changed = {};
    for (const prop of props)
        changed[prop] = getProperty(null, null, PATH, PLAYER, prop);
    state.conn?.emit_signal(null, PATH, 'org.freedesktop.DBus.Properties', 'PropertiesChanged',
        new GLib.Variant('(sa{sv}as)', [PLAYER, changed, []]));
}


function setProperty(conn, sender, path, iface, prop, value) {
    if (iface !== PLAYER)
        return false;
    if (prop === 'Shuffle')
        state.shuffle = value.unpack();
    else if (prop === 'LoopStatus')
        state.loop = value.unpack();
    else
        return false;
    emitChange([prop]);
    return true;
}


function methodCall(conn, sender, path, iface, method, params, invocation) {
    let seeked = false;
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
        state.position = 0;
    } else if (method === 'Previous') {
        state.track = (state.track - 1 + TRACKS.length) % TRACKS.length;
        state.position = 0;
    } else if (method === 'Seek') {
        setPosition(state.position + params.deepUnpack()[0]);
        seeked = true;
    } else if (method === 'SetPosition') {
        setPosition(params.deepUnpack()[1]);
        seeked = true;
    }
    invocation.return_value(null);
    if (seeked) {
        // Signal parameters are always a tuple, even for a single value
        conn.emit_signal(null, PATH, PLAYER, 'Seeked', new GLib.Variant('(x)', [Math.round(state.position)]));
    } else if (iface === PLAYER) {
        emitChange(['PlaybackStatus', 'Metadata']);
    }
}


function onBusAcquired(conn) {
    state.conn = conn;
    for (const info of Gio.DBusNodeInfo.new_for_xml(XML).interfaces) {
        conn.register_object(PATH, info, methodCall, getProperty, setProperty);
    }
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
        if (state.status === 'Playing') {
            state.position += 1000000;
            if (state.position >= TRACK_LENGTH_US) {
                state.track = (state.track + 1) % TRACKS.length;
                state.position = 0;
                emitChange(['Metadata']);
            }
        }
        return GLib.SOURCE_CONTINUE;
    });
}


Gio.bus_own_name(Gio.BusType.SESSION, BUS_NAME, Gio.BusNameOwnerFlags.NONE, onBusAcquired, null, null);
GLib.MainLoop.new(null, null).run();
