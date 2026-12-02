// L-bracket with countersunk mounting holes and a fillet: a typical CAD part (OpenSCAD CSG).
$fn = 96;
difference() {
  union() {
    cube([60, 30, 4]);
    cube([60, 4, 30]);
    // 6 mm fillet in the inside corner.
    translate([0, 4, 4]) difference() { cube([60, 6, 6]); translate([-1, 6, 6]) rotate([0, 90, 0]) cylinder(r = 6, h = 62); }
  }
  for (x = [12, 48]) {
    translate([x, 18, -1]) cylinder(d = 5.2, h = 10);
    translate([x, 18, 2.2]) cylinder(d1 = 5.2, d2 = 10, h = 2.81);
    translate([x, -1, 18]) rotate([-90, 0, 0]) cylinder(d = 5.2, h = 10);
  }
}
