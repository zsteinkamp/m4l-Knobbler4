# Transcribes Push's own device banks (Push2/custom_bank_definitions in Live's
# MIDI Remote Scripts) into src/pushBanks.yaml, the base layer of Bluhand's
# banks. Run through ./import.sh, which supplies the compiled module.
#
# The module is Live's bytecode, so it must run under the same Python minor
# version Live ships (3.11 for Live 12). It only imports two names from
# ableton.v2.control_surface, which the stub package next to this file fakes:
# `use(name)` records its chained calls instead of building a control.
#
# Slot syntax written (see src/k4-condSlots.ts): "A @ cond ; B @ cond ; C",
# "-" for an empty slot, conditions "Name=Value" / "Name!=Value" / "Name?"
# joined by " && " / " || ", evaluated left to right.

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


def main(pyc_path, live_version):
    code = marshal.loads(open(pyc_path, 'rb').read()[16:])
    mod = types.ModuleType('custom_bank_definitions')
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
        for bank, d in mod.BANK_DEFINITIONS[dev].items():
            out.append('  ' + quote(bank) + ':')
            for s in d['Parameters']:
                out.append('    - ' + quote(slot(s)))
    print('\n'.join(out))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
