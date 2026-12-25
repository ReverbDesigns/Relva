"""Installs the Python package into an empty environment and uses it there:   python3 python/test.py"""
import json, os, subprocess, sys, tempfile, venv

here = os.path.dirname(os.path.abspath(__file__)); version = json.load(open(os.path.join(here, "../package.json"), encoding="utf8"))["version"]
with tempfile.TemporaryDirectory() as tmp:
    tmp = os.path.realpath(tmp) # Windows may give a short name, such as RUNNER~1
    def sh(*args, code=0, **more):
        r = subprocess.run(args, cwd=tmp, capture_output=True, text=True, **more)
        assert r.returncode == code, (args, r.returncode, r.stdout, r.stderr); return r.stdout.replace("\r\n", "\n") + r.stderr
    sh(sys.executable, os.path.join(here, "pack.py"), os.path.join(tmp, "dist")); wheel = os.path.join(tmp, "dist", f"relva-{version}-py3-none-any.whl") # pip and setuptools may have said something too
    venv.create(os.path.join(tmp, "env"), with_pip=False); bin = os.path.join(tmp, "env", "Scripts" if os.name == "nt" else "bin"); exe = ".exe" if os.name == "nt" else ""; python, relva = os.path.join(bin, "python" + exe), os.path.join(bin, "relva" + exe)
    sh(sys.executable, "-m", "pip", "--python", python, "install", "--quiet", "--no-index", wheel)
    game = "table T { n: int }\nlet t = new T(1)\npure fn ask(t: T) -> int = attempt { t.n = 7; reject t.n }\nprint(ask(t), t.n, args())\npub fn twice(n: int) -> int = n * 2\n"
    with open(os.path.join(tmp, "game.rv"), "w") as f: f.write(game)
    assert sh(relva, "run", "game.rv", "--wasm", "--", "a b") == '7 1 ["a b"]\n'
    assert sh(relva, "run", "game.rv").splitlines()[-1] == "7 1 []" # says so first if there is no gcc
    assert "twice" in sh(relva, "build", "game.rv", "--js") and os.path.exists(os.path.join(tmp, "game.js"))
    assert sh(python, "-m", "relva", "check", "game.rv") == "no mistakes found\n"
    assert "there is no file" in sh(relva, "run", "none.rv", code=2)
    said = sh(python, "-c", "import relva; print(relva.__version__, relva.run('run', 'game.rv', '--wasm', capture_output=True, text=True).stdout.strip())")
    assert said == f"{version} 7 1 []\n", said
    assert "needs Node" in sh(relva, "run", "game.rv", code=1, env={**os.environ, "PATH": tmp})
print(f"Installed relva {version} for Python {sys.version.split()[0]} into an empty environment, and ran, checked and built a program there")
