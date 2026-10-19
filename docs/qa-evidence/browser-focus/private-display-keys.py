import ctypes as c
import ctypes.util
import sys
x = c.CDLL(ctypes.util.find_library('X11'))
t = c.CDLL(ctypes.util.find_library('Xtst'))
x.XOpenDisplay.restype = c.c_void_p
x.XStringToKeysym.argtypes = [c.c_char_p]
x.XStringToKeysym.restype = c.c_ulong
x.XKeysymToKeycode.argtypes = [c.c_void_p, c.c_ulong]
x.XKeysymToKeycode.restype = c.c_uint
x.XFlush.argtypes = [c.c_void_p]
x.XCloseDisplay.argtypes = [c.c_void_p]
t.XTestFakeKeyEvent.argtypes = [c.c_void_p, c.c_uint, c.c_int, c.c_ulong]
d = x.XOpenDisplay(None)
if not d: raise RuntimeError('private display unavailable')
for char in sys.argv[1]:
    key = x.XKeysymToKeycode(d, x.XStringToKeysym(char.encode()))
    if not key: raise RuntimeError('unsupported key')
    t.XTestFakeKeyEvent(d, key, 1, 0)
    t.XTestFakeKeyEvent(d, key, 0, 0)
x.XFlush(d)
x.XCloseDisplay(d)
