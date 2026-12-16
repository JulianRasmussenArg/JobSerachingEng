"""Prints one offer from a JSON file (as written by the TypeScript, Java or C# agent).

Usage: python print_offer.py OFFER.json [output_dir]   (default: ./out)

The candidate is read from agent/shared/candidate.json, or the file in JOBAGENT_PROFILE.
"""
import json
import os
import sys

from base import build

path = os.environ.get("JOBAGENT_PROFILE") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "agent", "shared", "candidate.json")
with open(path, encoding="utf-8") as f:
    profile = json.load(f)["profile"]
profile["languages"] = [tuple(x) for x in profile["languages"]]

with open(sys.argv[1], encoding="utf-8") as f:
    offer = json.load(f)
offer["comp"] = [tuple(x) for x in offer["comp"]]
offer["skills"] = [tuple(x) for x in offer["skills"]]

for p in build(profile, offer, sys.argv[2] if len(sys.argv) > 2 else "out"):
    print("wrote", p)
