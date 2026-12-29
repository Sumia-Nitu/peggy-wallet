"""Compile contracts with Foundry and export ABI bundles for the Python agent."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

from .abi import ABI_DIR, ROOT

CONTRACTS = ROOT / "contracts"


def _forge() -> str:
    f = shutil.which("forge")
    if not f:
        raise SystemExit("Foundry is not installed. See README: curl -L https://foundry.paradigm.xyz | bash && foundryup")
    return f


def build(quiet: bool = True) -> None:
    forge = _forge()
    env = dict(os.environ)
    subprocess.run([forge, "build"], cwd=CONTRACTS, env=env, check=True,
                   stdout=subprocess.DEVNULL if quiet else None)
    ABI_DIR.mkdir(parents=True, exist_ok=True)
    for name, src in (("GuardianWallet", "GuardianWallet.sol"), ("TestUSD", "TestUSD.sol"),
                      ("TestBDT", "TestUSD.sol"), ("GuardedPool", "GuardedPool.sol")):
        art = json.loads((CONTRACTS / "out" / src / f"{name}.json").read_text())
        def inspect(what: str) -> dict:
            out = subprocess.run([forge, "inspect", name, what, "--json"], cwd=CONTRACTS, env=env,
                                 check=True, capture_output=True, text=True).stdout
            return json.loads(out)
        bundle = {"abi": art["abi"], "bytecode": art["bytecode"]["object"],
                  "methods": art["methodIdentifiers"], "errors": inspect("errors"),
                  "events": inspect("events")}
        (ABI_DIR / f"{name}.json").write_text(json.dumps(bundle, indent=1))
    if not quiet:
        print(f"ABI bundles written to {ABI_DIR}")
