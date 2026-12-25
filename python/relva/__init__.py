"""The Relva programming language. This package brings the compiler and starts it with Node."""
import os
import shutil
import subprocess
import sys

from ._version import __version__

_COMMAND = os.path.join(os.path.dirname(os.path.abspath(__file__)), "_lang", "bin", "relva.js")


def run(*args, **options):
    """Runs the `relva` command, as in run("build", "game.rv", "--js"). Options go to subprocess.run."""
    node = shutil.which("node")
    if node is None:
        raise RuntimeError("Relva needs Node 20 or newer, and `node` was not found: https://nodejs.org")
    return subprocess.run([node, _COMMAND, *map(str, args)], **options)


def main():
    try:
        sys.exit(run(*sys.argv[1:]).returncode)
    except RuntimeError as e:
        sys.exit(str(e))
    except KeyboardInterrupt:
        sys.exit(130)
