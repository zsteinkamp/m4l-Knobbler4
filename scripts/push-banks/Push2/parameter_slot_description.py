from ableton.v2.control_surface import use  # noqa: F401


class XYMultiParameterSlot:
    # Live 13's XY pad slot: recorded so extract.py can tell it from a use().
    def __init__(self, *args, **kwargs):
        self.args = args
        self.kwargs = kwargs
