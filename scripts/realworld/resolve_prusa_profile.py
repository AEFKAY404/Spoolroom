#!/usr/bin/env python3
"""Flattens PrusaSlicer vendor-bundle profiles (which use `inherits = a; b`) into one
config file the CLI can --load. Usage:
  resolve_prusa_profile.py <vendor.ini> <printer> <print> <filament> <out.ini>
"""
import sys

def parse(path):
    sections, cur = {}, None
    for raw in open(path, encoding="utf-8"):
        line = raw.rstrip("\n")
        if line.startswith("[") and line.endswith("]"):
            cur = line[1:-1]
            sections[cur] = {}
        elif cur and "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            sections[cur][k.strip()] = v.strip()
    return sections

def resolve(sections, kind, name, seen=()):
    key = f"{kind}:{name}"
    if key not in sections:
        raise SystemExit(f"missing section {key}")
    own = sections[key]
    merged = {}
    for parent in [p.strip() for p in own.get("inherits", "").split(";") if p.strip()]:
        merged.update(resolve(sections, kind, parent, seen + (key,)))
    merged.update({k: v for k, v in own.items() if k != "inherits"})
    return merged

if __name__ == "__main__":
    vendor, printer, prnt, filament, out = sys.argv[1:6]
    s = parse(vendor)
    cfg = {}
    cfg.update(resolve(s, "printer", printer))
    cfg.update(resolve(s, "print", prnt))
    cfg.update(resolve(s, "filament", filament))
    for drop in ("compatible_printers", "compatible_printers_condition", "compatible_prints", "compatible_prints_condition", "renamed_from", "printer_model", "printer_variant", "default_print_profile", "default_filament_profile"):
        cfg.pop(drop, None)
    with open(out, "w", encoding="utf-8") as f:
        for k, v in sorted(cfg.items()):
            f.write(f"{k} = {v}\n")
