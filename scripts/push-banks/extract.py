# Transcribes Push's own device banks (Push2/custom_bank_definitions in Live's
# MIDI Remote Scripts) into src/pushBanks/<major.minor>.yaml, the base layer of Bluhand's
# banks. Run through ./import.sh, which supplies the compiled module.
#
# The module is Live's bytecode, so it must run under the same Python minor
# version Live ships (3.11 for Live 12, 3.14 for Live 13; import.sh picks it).
# It only imports a few names (Live 12 from ableton.v2.control_surface, Live 13
# from Push2.banking_util etc.), which the stub packages next to this file fake:
# `use(name)` records its chained calls instead of building a control.
#
# Slot syntax written (see src/k4-condSlots.ts): "A @ cond ; B @ cond ; C",
# "-" for an empty slot, conditions "Name=Value" / "Name!=Value" / "Name?"
# joined by " && " / " || ", evaluated left to right.

import json
import marshal
import os
import sys
import types

# -I (isolated mode) leaves the script directory off sys.path.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ableton.v2.control_surface import use  # noqa: E402  (the stub)

# Racks are laid out from their macros by k4-bluhand, and ProxyAudioEffect is
# not a device a user focuses.
SKIP = {
    'AudioEffectGroupDevice',
    'DrumGroupDevice',
    'InstrumentGroupDevice',
    'MidiEffectGroupDevice',
    'ProxyAudioEffectDevice',
}


def slot(s):
    if isinstance(s, str):
        return s if s else '-'
    cases = []
    name = s.desc[0]
    cond = ''
    pending = None
    for attr, a in s.desc[1:]:
        if attr == 'if_parameter':
            if cond:
                raise Exception('nested if_parameter in ' + repr(s.desc))
            pending = (a[0], '')
        elif attr in ('and_parameter', 'or_parameter'):
            pending = (a[0], ' && ' if attr == 'and_parameter' else ' || ')
        elif attr == 'has_value':
            cond += pending[1] + pending[0] + '=' + str(a[0])
        elif attr == 'does_not_have_value':
            cond += pending[1] + pending[0] + '!=' + str(a[0])
        elif attr == 'is_available':
            cond += pending[1] + pending[0] + ('?' if a[0] else '!?')
        elif attr == 'else_use':
            cases.append((name, cond))
            name = a[0]
            cond = ''
        elif attr in ('with_name', 'with_name_transformer'):
            pass  # Push's display label; Bluhand shows Live's parameter name
        else:
            raise Exception('unknown call ' + attr + ' in ' + repr(s.desc))
    cases.append((name, cond))
    return ' ; '.join((n or '-') + (' @ ' + c if c else '') for n, c in cases)


def quote(text):
    return "'" + text.replace("'", "''") + "'"


def main(pyc_path, live_version, aliases_path=None):
    aliases = json.load(open(aliases_path)) if aliases_path else {}
    code = marshal.loads(open(pyc_path, 'rb').read()[16:])
    # Live 13 imports .banking_util / .parameter_slot_description: run it as
    # part of the stub Push2 package.
    mod = types.ModuleType('Push2.custom_bank_definitions')
    mod.__package__ = 'Push2'
    exec(code, mod.__dict__)
    out = [
        '# GENERATED from Live ' + live_version + "'s Push2/custom_bank_definitions",
        '# by scripts/push-banks/import.sh. Do not edit: change Bluhand\'s banks in',
        '# src/bankOverrides.yaml, and add devices Push lacks to src/deviceBanks.yaml.',
        '',
    ]
    for dev in sorted(mod.BANK_DEFINITIONS):
        if dev in SKIP:
            continue
        out.append(dev + ':')
        banks = mod.BANK_DEFINITIONS[dev]
        for bank, d in banks.items():
            out.append('  ' + quote(bank) + ':')
            for s in d['Parameters']:
                out.append('    - ' + quote(slot(s)))
        # Push's upper button row for each bank: toggles, page switches and
        # actions. Bluhand shows the ones it can bind on Options pages.
        with_options = [(b, d['Options']) for b, d in banks.items() if d.get('Options')]
        if with_options:
            out.append('  _options:')
            for bank, opts in with_options:
                out.append('    ' + quote(bank) + ':')
                for s in opts:
                    out.append('      - ' + quote(slot(s)))
        # Push's option names for real parameters ("Filter" = "Filter On"),
        # from options.py.
        if aliases.get(dev):
            out.append('  _aliases:')
            for name, param in sorted(aliases[dev].items()):
                out.append('    ' + quote(name) + ': ' + quote(param))
    print('\n'.join(out))


if __name__ == '__main__':
    main(*sys.argv[1:4])
