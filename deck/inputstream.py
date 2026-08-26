#!/usr/bin/env python3
"""Runs ON the Steam Deck. Reads the built-in controller's raw HID reports and prints
one JSON line per change (max ~60/s). No dependencies. Usage: python3 inputstream.py [/dev/hidrawN]
The report layout is the one documented by the community (steam-deck-tools, SDGyroDSU)."""
import glob, json, os, struct, sys, time

def find_device():
    for path in sorted(glob.glob('/sys/class/hidraw/hidraw*')):
        try:
            uevent = open(os.path.join(path, 'device', 'uevent')).read()
        except OSError:
            continue
        if '28DE:00001205' in uevent.upper() and 'INPUT2' in uevent.upper():
            return '/dev/' + os.path.basename(path)
    for path in sorted(glob.glob('/sys/class/hidraw/hidraw*')):
        try:
            if 'Steam Controller' in open(os.path.join(path, 'device', 'uevent')).read():
                return '/dev/' + os.path.basename(path)
        except OSError:
            pass
    return None

BUTTONS = [  # (byte offset from report start, bit mask, name)
    (8, 0x01, 'R2'), (8, 0x02, 'L2'), (8, 0x04, 'R1'), (8, 0x08, 'L1'),
    (8, 0x10, 'Y'), (8, 0x20, 'B'), (8, 0x40, 'X'), (8, 0x80, 'A'),
    (9, 0x01, 'DUP'), (9, 0x02, 'DRIGHT'), (9, 0x04, 'DLEFT'), (9, 0x08, 'DDOWN'),
    (9, 0x10, 'SELECT'), (9, 0x20, 'STEAM'), (9, 0x40, 'START'), (9, 0x80, 'L5'),
    (10, 0x01, 'R5'), (10, 0x02, 'LPADCLICK'), (10, 0x04, 'RPADCLICK'),
    (10, 0x08, 'LPADTOUCH'), (10, 0x10, 'RPADTOUCH'), (10, 0x40, 'L3'),
    (11, 0x04, 'R3'),
    (13, 0x02, 'L4'), (13, 0x04, 'R4'), (13, 0x40, 'LSTICKTOUCH'), (13, 0x80, 'RSTICKTOUCH'),
    (14, 0x04, 'QAM'),
]

def parse(b):
    if len(b) < 64 or b[0] != 1 or b[2] != 9:
        return None
    buttons = [name for off, mask, name in BUTTONS if b[off] & mask]
    lpx, lpy, rpx, rpy = struct.unpack_from('<hhhh', b, 16)
    lt, rt = struct.unpack_from('<HH', b, 44)
    lsx, lsy, rsx, rsy = struct.unpack_from('<hhhh', b, 48)
    lpp, rpp = struct.unpack_from('<HH', b, 56)
    return {
        'b': buttons,
        'ls': [lsx, lsy], 'rs': [rsx, rsy],
        'lp': [lpx, lpy], 'rp': [rpx, rpy],
        'lt': lt, 'rt': rt,
        'lpp': lpp, 'rpp': rpp,
    }

def main():
    dev = sys.argv[1] if len(sys.argv) > 1 else find_device()
    if not dev:
        print(json.dumps({'error': 'Steam Deck controller HID device not found'}), flush=True)
        sys.exit(1)
    print(json.dumps({'device': dev}), flush=True)
    last = None
    last_t = 0.0
    with open(dev, 'rb', buffering=0) as f:
        while True:
            data = f.read(64)
            if not data:
                break
            st = parse(data)
            if st is None:
                continue
            now = time.monotonic()
            # rate-limit analog-only changes; always send button changes right away
            if last is not None and st['b'] == last['b'] and now - last_t < 1 / 60:
                continue
            key = json.dumps(st, separators=(',', ':'))
            if last is not None and key == json.dumps(last, separators=(',', ':')):
                continue
            print(key, flush=True)
            last, last_t = st, now

if __name__ == '__main__':
    try:
        main()
    except (KeyboardInterrupt, BrokenPipeError):
        pass
