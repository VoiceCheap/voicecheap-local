"""Informational only. This fork has no upstream update channel."""

from .application import installed_application


def install_info(app=None):
    app = app or installed_application()
    return app.info() | {
        'automatic': False,
        'instructions': 'Manual updates only. Review https://github.com/VoiceCheap/voicecheap-local before updating.',
    }
