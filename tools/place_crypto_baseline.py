"""Puts Downloads/crypto_scalper.py where the crypto book work expects it: crypto/baseline/crypto_scalper.py (unchanged copy, hash checked).
Also moves the step-1 work from C:/Users/<you>/crypto-scalper (pull_data.py, FINDINGS_01_data.md, data/) into crypto/ if it is still there.
Safe to re-run: never overwrites a baseline copy that differs from the source without saying so. No network, no orders.
Run from anywhere:  python tools/place_crypto_baseline.py"""
import hashlib, pathlib, shutil, sys
home = pathlib.Path.home(); repo = pathlib.Path(__file__).resolve().parent.parent
src = home / "Downloads" / "crypto_scalper.py"; dst = repo / "crypto" / "baseline" / "crypto_scalper.py"
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()[:16]
if not src.exists(): sys.exit("not found: " + str(src) + " (put crypto_scalper.py in Downloads and re-run)")
dst.parent.mkdir(parents=True, exist_ok=True)
if dst.exists() and sha(dst) != sha(src): sys.exit("crypto/baseline/crypto_scalper.py already exists and DIFFERS from Downloads; not overwriting. Remove it first if you want the new one.")
shutil.copy2(src, dst); print("baseline:", dst, sha(dst))
old = home / "crypto-scalper"
for name in ("pull_data.py", "FINDINGS_01_data.md"):
    f = old / name
    if f.exists(): shutil.copy2(f, repo / "crypto" / name); print("copied", name)
if (old / "data").exists():
    (repo / "crypto" / "data").mkdir(exist_ok=True)
    for f in (old / "data").glob("*.csv"): shutil.copy2(f, repo / "crypto" / "data" / f.name); print("copied data/" + f.name)
print("done. crypto/data/ is gitignored (large).")
