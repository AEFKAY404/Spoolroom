#!/usr/bin/env python3
"""Writes simple ASCII STL test models (mm) into the given directory."""
import math, os, sys

def tri(f, a, b, c):
    f.write("facet normal 0 0 0\n outer loop\n")
    for p in (a, b, c):
        f.write(f"  vertex {p[0]:.4f} {p[1]:.4f} {p[2]:.4f}\n")
    f.write(" endloop\nendfacet\n")

def box(f, x0, y0, z0, x1, y1, z1):
    v = [(x0,y0,z0),(x1,y0,z0),(x1,y1,z0),(x0,y1,z0),(x0,y0,z1),(x1,y0,z1),(x1,y1,z1),(x0,y1,z1)]
    for a,b,c in [(0,2,1),(0,3,2),(4,5,6),(4,6,7),(0,1,5),(0,5,4),(1,2,6),(1,6,5),(2,3,7),(2,7,6),(3,0,4),(3,4,7)]:
        tri(f, v[a], v[b], v[c])

def cylinder(f, r, h, n=96):
    for i in range(n):
        a0, a1 = 2*math.pi*i/n, 2*math.pi*(i+1)/n
        p0, p1 = (r*math.cos(a0), r*math.sin(a0)), (r*math.cos(a1), r*math.sin(a1))
        tri(f, (0,0,0), (p1[0],p1[1],0), (p0[0],p0[1],0))
        tri(f, (0,0,h), (p0[0],p0[1],h), (p1[0],p1[1],h))
        tri(f, (p0[0],p0[1],0), (p1[0],p1[1],0), (p1[0],p1[1],h))
        tri(f, (p0[0],p0[1],0), (p1[0],p1[1],h), (p0[0],p0[1],h))

def write(path, fn):
    with open(path, "w") as f:
        f.write("solid m\n"); fn(f); f.write("endsolid m\n")

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
write(f"{out}/cube20.stl", lambda f: box(f, 0, 0, 0, 20, 20, 20))
write(f"{out}/cylinder30x40.stl", lambda f: cylinder(f, 15, 40))
# T shape: 10 mm pillar under a 40 mm wide cap -> needs supports
def tee(f):
    box(f, 15, 15, 0, 25, 25, 20)
    box(f, 0, 15, 20, 40, 25, 26)
write(f"{out}/tee_overhang.stl", tee)
write(f"{out}/plate_60x40x3.stl", lambda f: box(f, 0, 0, 0, 60, 40, 3))
