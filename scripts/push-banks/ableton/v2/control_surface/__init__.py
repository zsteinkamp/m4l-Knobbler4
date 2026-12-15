# Stub of the two names Push2/custom_bank_definitions imports (see extract.py).
BANK_MAIN_KEY = 'Main'
BANK_PARAMETERS_KEY = 'Parameters'


class use:
    def __init__(self, name):
        self.desc = [name]

    def __getattr__(self, attr):
        def call(*args, **kwargs):
            self.desc.append((attr, args))
            return self

        return call
