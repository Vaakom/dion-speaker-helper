"""One popup connection, one screen-share PNG. No browser-supplied paths."""
import base64
import datetime as dt
import json
import os
from pathlib import Path
import re
import struct
import tempfile
import time
import zlib

from lifecycle import lifecycle_path

MAX_BYTES = 16 * 1024 * 1024


def alive(pid):
    if type(pid) is not int or pid <= 0 or pid > 0xffffffff:
        return False
    if os.name != 'nt':
        os.kill(pid, 0)
        return True
    import ctypes
    k = ctypes.windll.kernel32
    k.OpenProcess.restype = ctypes.c_void_p
    handle = k.OpenProcess(0x100000, False, pid)
    if not handle:
        return False
    try:
        return k.WaitForSingleObject(ctypes.c_void_p(handle), 0) == 258
    finally:
        k.CloseHandle(ctypes.c_void_p(handle))


def read(path, fresh=False):
    if fresh and not -1 <= time.time() - path.stat().st_mtime <= 5:
        raise ValueError('Устарел статус встречи.')
    return json.loads(path.read_text('utf-8-sig'))


def recording(config, identity):
    active = read(Path(config['active']))
    session = Path(active['session']).resolve(strict=True)
    if (session.parent != Path(config['sessions']).resolve(strict=True)
            or not re.fullmatch(r'\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_[\w -]+', session.name)
            or (session / 'stop.flag').exists() or not alive(active['pid'])):
        raise ValueError('Нет активной записи.')
    status = read(session / 'status.json', fresh=True)
    binding = read(session / 'meta.json').get('meeting_watch_binding')
    if status['state'] != 'recording' or not binding or any(
            binding.get(k) != identity[k] for k in ('client', 'tab', 'meeting_id')):
        raise ValueError('Запись не привязана к этой встрече.')
    life = read(lifecycle_path(config['journals'], identity['client'], identity['tab']), fresh=True)
    if (life['state'] != 'active' or any(life.get(k) != v for k, v in identity.items())
            or not -1 <= time.time() - life['last_at'] <= 5):
        raise ValueError('Документ встречи изменился.')
    return session, active['pid'], binding['bound_at']


def valid_png(data):
    if not data.startswith(b'\x89PNG\r\n\x1a\n'):
        return False
    pos = 8
    pixels = bytearray()
    while pos + 12 <= len(data):
        size, kind = struct.unpack_from('>I4s', data, pos)
        end = pos + 8 + size
        if end+4 > len(data) or zlib.crc32(data[pos+4:end]) != struct.unpack_from('>I', data, end)[0]:
            return False
        if pos == 8:
            if kind != b'IHDR' or size != 13:
                return False
            w, h, depth, mode, comp, filt, interlace = struct.unpack_from('>IIBBBBB', data, pos+8)
            if not (1 <= w <= 4096 and 1 <= h <= 4096 and depth == 8 and mode in (2, 6)
                    and not (comp or filt or interlace)):
                return False
            stride = 1 + w * (4 if mode == 6 else 3)
        elif kind == b'IDAT':
            pixels.extend(data[pos+8:end])
        elif kind == b'IEND':
            if size or end+4 != len(data) or not pixels:
                return False
            inflater = zlib.decompressobj()
            raw = inflater.decompress(pixels, h*stride+1)
            return (inflater.eof and not inflater.unused_data and len(raw) == h*stride
                    and all(x <= 4 for x in raw[::stride]))
        elif kind not in (b'sRGB', b'gAMA', b'cHRM', b'pHYs', b'sBIT'):
            return False
        pos = end+4
    return False


class Capture:
    def __init__(self, config, msg):
        self.config = config
        self.identity = {k:msg[k] for k in ('client', 'tab', 'page_id', 'meeting_id')}
        self.started = time.time()
        self.deadline = time.monotonic()+20
        self.bound = recording(config, self.identity)
        self.notes = Path(config['notes']).resolve(strict=True)
        self.data = bytearray()
        self.count = 0

    def handle(self, msg):
        if time.monotonic() > self.deadline:
            raise ValueError('Время ожидания истекло.')
        if msg['type'] == 'screen_part':
            if (self.count >= 373 or msg['index'] != self.count or not isinstance(msg['data'], str)
                    or not 1 <= len(msg['data']) <= 60000):
                raise ValueError('Нарушена последовательность фрагментов.')
            self.data.extend(base64.b64decode(msg['data'], validate=True))
            if len(self.data) > MAX_BYTES:
                raise ValueError('Слишком большой кадр.')
            self.count += 1
            return {'ok':True, 'state':'screen_part'}
        if (msg['type'] != 'screen_save' or msg['count'] != self.count
                or type(msg['at']) is not int or not self.started-1 <= msg['at']/1000 <= time.time()+1
                or not valid_png(self.data)):
            raise ValueError('Некорректный кадр.')
        clock = dt.datetime.fromtimestamp(msg['at']/1000).strftime('%H-%M-%S')
        prefix = f'{self.bound[0].name} — экран {clock}'
        with tempfile.NamedTemporaryFile(dir=self.notes, suffix='.tmp', delete=False) as f:
            tmp = Path(f.name)
        try:
            tmp.write_bytes(self.data)
            for i in range(1, 1001):
                dest = self.notes / (prefix + ('' if i == 1 else f'-{i}') + '.png')
                if dest.exists():
                    continue
                if recording(self.config, self.identity) != self.bound or time.monotonic() > self.deadline:
                    raise ValueError('Запись изменилась.')
                try:
                    if os.name == 'nt':
                        tmp.rename(dest)
                    else:
                        os.link(tmp, dest)
                except FileExistsError:
                    continue
                return {'ok':True, 'state':'screen_saved', 'clock':clock.replace('-', ':')}
            raise ValueError('Нет свободного имени.')
        finally:
            tmp.unlink(missing_ok=True)
