"""Peggy Wallet command line (package name: gwallet).

  python -m gwallet                 everything: demo, suites, checks, dashboard
  python -m gwallet build           compile contracts and export ABI bundles (needs Foundry)
  python -m gwallet contract-tests  forge unit + fuzz + invariant tests
  python -m gwallet demo            the 6-scene story on a fresh local chain
  python -m gwallet verify-replay   re-run the demo and compare every tx hash with the committed manifest
  python -m gwallet secrets         secure-configuration checks
  python -m gwallet live            live risk dashboard at http://127.0.0.1:8800 while the demo plays
  python -m gwallet testnet         run on Sepolia for real tx hashes (see gwallet/testnet.py)
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

from .abi import ABI_DIR, ROOT

OUT = ROOT / "outputs"
EXPECTED = ROOT / "scenarios" / "expected_manifest.json"


def contract_tests() -> dict | None:
    forge = shutil.which("forge")
    if not forge:
        print("  (forge not installed: skipping contract tests)")
        return None
    p = subprocess.run([forge, "test"], cwd=ROOT / "contracts", capture_output=True, text=True)
    text = re.sub(r"\x1b\[[0-9;]*m", "", p.stdout + p.stderr)
    (OUT / "contract_tests.txt").write_text(text)
    m = re.search(r"(\d+) tests passed, (\d+) failed", text)
    res = {"passed": int(m.group(1)), "failed": int(m.group(2))} if m else {"passed": 0, "failed": -1}
    print(f"  Contract tests: {res['passed']} passed, {res['failed']} failed")
    return res


def main() -> None:
    ap = argparse.ArgumentParser(prog="gwallet")
    ap.add_argument("command", nargs="?", default="all",
                    choices=["all", "build", "contract-tests", "demo", "verify-replay", "secrets", "testnet",
                             "update-expected", "live"])
    args = ap.parse_args()
    OUT.mkdir(exist_ok=True)

    if args.command == "build" or not (ABI_DIR / "GuardianWallet.json").exists():
        from .build import build
        build(quiet=False)
        if args.command == "build":
            return
    if args.command == "contract-tests":
        contract_tests()
        return
    if args.command == "live":
        from .live import serve
        serve(OUT)
        return
    if args.command == "testnet":
        from .testnet import run_testnet
        run_testnet(OUT)
        return
    if args.command == "secrets":
        from .security_checks import run_checks
        for c in run_checks([ROOT / "gwallet", ROOT / "contracts" / "src", OUT]):
            print(f"  {'PASS' if c['pass'] else 'FAIL'}  {c['check']}: {c['detail']}")
        return

    from .scenarios import run_story, verify_replay
    story = run_story(OUT)
    manifest = json.loads((OUT / "replay_manifest.json").read_text())
    if args.command == "update-expected":
        EXPECTED.write_text(json.dumps(manifest, indent=1))
        print(f"Expected manifest updated: {EXPECTED}")
        return
    replay = verify_replay(manifest, json.loads(EXPECTED.read_text())) if EXPECTED.exists() else None
    if replay:
        print(f"\nReplay check against committed manifest: {'IDENTICAL' if replay['identical'] else 'DIFFERENT'} "
              f"({replay['tx_hashes_compared']} tx hashes)")
        for d in replay["diffs"][:5]:
            print("  diff:", d)
    if args.command in ("demo", "verify-replay"):
        if args.command == "verify-replay" and replay and not replay["identical"]:
            sys.exit(1)
        return

    from .chain import Chain
    from .security_checks import run_checks
    from .suites import (ablation_study, failure_injection_suite, independent_verification,
                         intent_verification_suite, limitation_disclosure, policy_bypass_suite)
    print("\nRunning attack, intent, failure-injection, verification, ablation and limitation suites ...")
    with Chain() as chain:
        attacks = policy_bypass_suite(chain)
        intents = intent_verification_suite(chain)
        failures = failure_injection_suite(chain, OUT)
        verification = independent_verification(chain)
        ablation = ablation_study(chain)
        limitations = limitation_disclosure(chain)
    ct = contract_tests()
    secrets = run_checks([ROOT / "gwallet", ROOT / "contracts" / "src", OUT])
    tn_path = OUT / "testnet_evidence.json"
    res = {"story": story, "attacks": attacks, "intents": intents, "failures": failures,
           "verification": verification, "ablation": ablation,
           "limitations": limitations, "secrets": secrets, "replay": replay, "contract_tests": ct,
           "testnet": json.loads(tn_path.read_text()) if tn_path.exists() else None}
    (OUT / "results.json").write_text(json.dumps(res, indent=1, default=str))
    print(f"  Attacks blocked (full system): {sum(not a['success'] for a in attacks['attacks'])}/{len(attacks['attacks'])}")
    print(f"  Intent-tampering cases handled correctly: {sum(x['correct'] for x in intents)}/{len(intents)}")
    print(f"  Failure-injection cases passed (no duplicates, truthful status): {sum(x['pass'] for x in failures)}/{len(failures)}")
    print(f"  Prohibited AI actions rejected by contract: {verification['rejected']}/{verification['prohibited_attempts']}"
          f"   legitimate accepted: {verification['legit_accepted']}/{verification['legit_attempts']}")
    for a in ablation:
        print(f"  ablation {a['config']:<44} attack success {a['attack_success_rate']:>4.0%}  "
              f"unauthorised {a['unauthorized_outflow_usd']:>9,.0f}")
    print(f"  Secret checks: {sum(c['pass'] for c in secrets)}/{len(secrets)} passed")
    from .dashboard import render
    print(f"\nDashboard: {render(res, OUT / 'dashboard.html')}")


if __name__ == "__main__":
    main()
