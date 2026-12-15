# Push's option buttons often name a parameter differently ("L Delay Sync" is
# Delay's "L Sync"). They're made in each device's decorator (Push2/<device>.py)
# as DeviceOnOffOption / DeviceSwitchOption around get_parameter_by_name(...),
# or in Live 13 through the decorator's _add_on_off_option / _add_switch_option.
# This runs every decorator's __init__ against stubs that record those calls,
# maps decorators to device classes through Push2/device_decorator_factory, and
# prints {device: {option name: parameter name}} as JSON for extract.py.
#   python -I options.py <dir of Push2 *.pyc>
import sys, marshal, types, importlib.abc, importlib.util, os, json
ROOT = sys.argv[1]
calls = []

class Any:
    def __init__(self, *a, **k): pass
    def __init_subclass__(cls, **k): pass
    def __call__(self, *a, **k): return Any()
    def __getattr__(self, n):
        if n.startswith('__') and n.endswith('__'): raise AttributeError(n)
        return Any()
    def __iter__(self): return iter([])
    def __len__(self): return 0
    def __bool__(self): return True
    def __mro_entries__(self, bases): return (type('AnyBase%d' % id(self), (AnyBase,), {}),)
    def __add__(self, o): return o
    __radd__ = __add__
    def __sub__(self, o): return 0
    __rsub__ = __sub__
    def __int__(self): return 0
    def __index__(self): return 0
    def __lt__(self, o): return False
    __gt__ = __le__ = __ge__ = __lt__
    def __getitem__(self, k): return Any()
    def __or__(self, o): return self
    def __eq__(self, o): return False
    def __hash__(self): return id(self)
class AnyMeta(type):
    def __getattr__(cls, n):
        if n.startswith('__') and n.endswith('__'): raise AttributeError(n)
        return Any()
class AnyBase(metaclass=AnyMeta):
    def __init__(self, *a, **k): pass
    def __init_subclass__(cls, **k): pass
    def __getattr__(self, n):
        if n.startswith('__') and n.endswith('__'): raise AttributeError(n)
        return Any()
    def register_disconnectables(self, x): return x
    def register_disconnectable(self, x): return x
    # Live 13's decorators add options through these base-class helpers
    # instead of calling DeviceOnOffOption / DeviceSwitchOption themselves.
    def _add_on_off_option(self, *a, **k): return option('onoff')(*a, **k)
    def _add_switch_option(self, *a, **k): return option('switch')(*a, **k)

class Param:
    def __init__(self, name): self.name = name
    def __getattr__(self, n):
        if n.startswith('__'): raise AttributeError(n)
        return Any()
def get_parameter_by_name(obj, name): return Param(name)
def option(kind):
    def f(*a, **k):
        name = k.get('name', a[0] if a else None)
        host = k.get('property_host') or k.get('parameter')
        pname = k.get('pname') or k.get('property_name')
        p = host.name if isinstance(host, Param) else pname
        calls.append({'kind': kind, 'name': name, 'param': p,
                      'labels': list(k.get('labels') or [])})
        return Any()
    return f

class Listener:
    def __init__(self, f): self.f = f
    def __get__(self, obj, cls): return Any()
def listens(*a, **k): return Listener
class StubModule(types.ModuleType):
    def __getattr__(self, n):
        if n.startswith('__'): raise AttributeError(n)
        special = {'get_parameter_by_name': get_parameter_by_name,
                   'DeviceOnOffOption': option('onoff'),
                   'DeviceSwitchOption': option('switch'),
                   'listens': listens, 'listenable_property': Any(),
                   'liveobj_valid': lambda *a: True}
        if n in special: return special[n]
        # a named stub class, so the factory's table can be read
        if n[:1].isupper(): return type(n, (AnyBase,), {})
        return Any()

class Finder(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    def find_spec(self, name, path, target=None):
        return importlib.util.spec_from_loader(name, self, is_package=True)
    def create_module(self, spec): return StubModule(spec.name)
    def exec_module(self, m): m.__path__ = []
sys.meta_path.insert(0, Finder())

out = {}
for fn in sorted(os.listdir(ROOT)):
    if not fn.endswith('.pyc'): continue
    code = marshal.loads(open(os.path.join(ROOT, fn), 'rb').read()[16:])
    mod = StubModule('Push2.' + fn[:-4]); mod.__package__ = 'Push2'
    try: exec(code, mod.__dict__)
    except Exception:
        continue  # not a decorator module (or one the stubs can't run)
    for k, v in list(mod.__dict__.items()):
        if isinstance(v, type) and k.endswith('Decorator') and v.__module__ == mod.__name__:
            calls.clear()
            try: v(live_object=Any(), additional_properties={})
            except Exception:
                pass  # keeps the calls it made before failing
            if calls: out[k] = list(calls)
# The factory: device class name -> decorator class name.
fac = {}
code = marshal.loads(open(os.path.join(ROOT, 'device_decorator_factory.pyc'), 'rb').read()[16:])
mod = StubModule('Push2.device_decorator_factory'); mod.__package__ = 'Push2'
exec(code, mod.__dict__)
for v in mod.__dict__.values():
    if isinstance(v, type):
        for a in vars(v).values():
            if isinstance(a, dict):
                for dev, dec in a.items():
                    if isinstance(dev, str) and isinstance(dec, type): fac[dev] = dec.__name__
# Options whose parameter follows a Push-only selector are not fixed aliases:
# Wavetable's "Osc" is Osc 1 On or Osc 2 On by the Oscillator switch (it and
# Simpler are described by hand in src/k4-controls.ts).
DYNAMIC = {'InstrumentVector', 'OriginalSimpler'}
aliases = {}
for dev, dec in sorted(fac.items()):
    if dev in DYNAMIC: continue
    m = {}
    for c in out.get(dec, []):
        if c['param'] and c['param'] != c['name']: m[c['name']] = c['param']
    if m: aliases[dev] = m
print(json.dumps(aliases, indent=1, sort_keys=True))
