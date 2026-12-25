"""Makes the Python package out of the compiler in this repository:   python3 python/pack.py [folder]
The version comes from package.json, so npm and PyPI can't disagree. Needs setuptools."""
import json, os, shutil, subprocess, sys, tempfile

here = os.path.dirname(os.path.abspath(__file__)); root = os.path.dirname(here)
out = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, "dist"))
version = json.load(open(os.path.join(root, "package.json"), encoding="utf8"))["version"]
with tempfile.TemporaryDirectory() as tmp:
    work = os.path.join(tmp, "relva"); os.mkdir(work)
    for f in ("pyproject.toml", "README.md"): shutil.copy(os.path.join(here, f), work)
    shutil.copy(os.path.join(root, "LICENSE"), work)
    shutil.copytree(os.path.join(here, "relva"), os.path.join(work, "relva"), ignore=shutil.ignore_patterns("__pycache__"))
    with open(os.path.join(work, "relva", "_version.py"), "w") as f: f.write(f'__version__ = "{version}"\n')
    for d in ("bin", "src", "runtime"): shutil.copytree(os.path.join(root, d), os.path.join(work, "relva", "_lang", d), ignore=shutil.ignore_patterns("__pycache__", "*.o"))
    shutil.copy(os.path.join(root, "package.json"), os.path.join(work, "relva", "_lang"))
    os.makedirs(out, exist_ok=True)
    subprocess.run([sys.executable, "-m", "pip", "wheel", "--quiet", "--no-deps", "--no-build-isolation", "--no-index", "-w", out, work], check=True)
print(os.path.join(out, f"relva-{version}-py3-none-any.whl"))
