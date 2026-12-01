#!/usr/bin/env python3
"""Fake MPRIS player. Usage: mock-mpris.py [NAME] [paused]
Start several with different names to test cycling between sources."""
import sys
from gi.repository import Gio, GLib

NAME = sys.argv[1] if len(sys.argv) > 1 else 'Mock'
PAUSED = 'paused' in sys.argv[2:]
BUS_NAME = 'org.mpris.MediaPlayer2.mock_' + ''.join(c if c.isalnum() else '_' for c in NAME.lower())
PATH = '/org/mpris/MediaPlayer2'
ROOT = 'org.mpris.MediaPlayer2'
PLAYER = ROOT + '.Player'
TRACKS = [(f'{NAME} Track {i}', f'{NAME} Artist') for i in range(1, 4)]

XML = f'''<node>
  <interface name="{ROOT}">
    <method name="Raise"/><method name="Quit"/>
    <property name="CanQuit" type="b" access="read"/>
    <property name="CanRaise" type="b" access="read"/>
    <property name="HasTrackList" type="b" access="read"/>
    <property name="Identity" type="s" access="read"/>
  </interface>
  <interface name="{PLAYER}">
    <method name="Next"/><method name="Previous"/><method name="Pause"/>
    <method name="PlayPause"/><method name="Stop"/><method name="Play"/>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="Metadata" type="a{{sv}}" access="read"/>
    <property name="Position" type="x" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="CanControl" type="b" access="read"/>
  </interface>
</node>'''

state = {'status': 'Paused' if PAUSED else 'Playing', 'track': 0, 'conn': None}
flag = lambda v: GLib.Variant('b', v)


def metadata():
    title, artist = TRACKS[state['track']]
    return GLib.Variant('a{sv}', {
        'mpris:trackid': GLib.Variant('o', f'/mock/track/{state["track"]}'),
        'mpris:length': GLib.Variant('x', 180_000_000),
        'xesam:title': GLib.Variant('s', title),
        'xesam:artist': GLib.Variant('as', [artist]),
        'xesam:album': GLib.Variant('s', 'Mock Album'),
        # 'mpris:artUrl': GLib.Variant('s', 'file:///path/to/cover.png'),
    })


def get_property(conn, sender, path, iface, prop):
    if iface == ROOT:
        return {'CanQuit': flag(False), 'CanRaise': flag(False), 'HasTrackList': flag(False),
                'Identity': GLib.Variant('s', NAME)}[prop]
    return {
        'PlaybackStatus': GLib.Variant('s', state['status']),
        'Metadata': metadata(),
        'Position': GLib.Variant('x', 0),
        'CanGoNext': flag(True), 'CanGoPrevious': flag(True), 'CanPlay': flag(True),
        'CanPause': flag(True), 'CanSeek': flag(False), 'CanControl': flag(True),
    }[prop]


def method_call(conn, sender, path, iface, method, params, invocation):
    if method == 'Play':
        state['status'] = 'Playing'
    elif method == 'Pause':
        state['status'] = 'Paused'
    elif method == 'PlayPause':
        state['status'] = 'Paused' if state['status'] == 'Playing' else 'Playing'
    elif method == 'Stop':
        state['status'] = 'Stopped'
    elif method == 'Next':
        state['track'] = (state['track'] + 1) % len(TRACKS)
    elif method == 'Previous':
        state['track'] = (state['track'] - 1) % len(TRACKS)
    invocation.return_value(None)
    if iface == PLAYER:
        changed = {'PlaybackStatus': get_property(conn, None, PATH, PLAYER, 'PlaybackStatus'),
                   'Metadata': metadata()}
        conn.emit_signal(None, PATH, 'org.freedesktop.DBus.Properties', 'PropertiesChanged',
                         GLib.Variant('(sa{sv}as)', (PLAYER, changed, [])))


def on_bus_acquired(conn, name):
    for info in Gio.DBusNodeInfo.new_for_xml(XML).interfaces:
        conn.register_object(PATH, info, method_call, get_property, None)


Gio.bus_own_name(Gio.BusType.SESSION, BUS_NAME, Gio.BusNameOwnerFlags.NONE, on_bus_acquired, None, None)
GLib.MainLoop().run()
