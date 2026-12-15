"""Usage: python generate.py [output_dir]   (default: ./out)"""
import sys
from base import build
from sample_profile import PROFILE
from offers_example import OFFERS

out = sys.argv[1] if len(sys.argv) > 1 else "out"
for offer in OFFERS:
    for path in build(PROFILE, offer, out):
        print("wrote", path)
