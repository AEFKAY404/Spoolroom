"""Spoolroom engine model contract 2 (v2.7): applied to OrcaWasm's bridge/slicer.cpp after
spoolroom_model_patch.py (contract 1). docs/ENGINE_CONTRACT.md.

Adds, on top of contract 1 (which it keeps unchanged):
- material slots: a slot (OrcaSlicer extruder, 1-based) per part volume, and "material-slot"
  triangle painting (OrcaSlicer's multi-material segmentation); slots are checked against the
  number of filaments configured;
- filament changes by height for a plate (OrcaSlicer's own per-layer tool changes on a plate
  printed with one filament; with manual_filament_change the printer's change_filament_gcode);
- prime tower placement from the tower's real first-layer footprint (after slicing, including
  brim and stabilisation cone), clear of the objects' real first layer (with supports and
  brims), excluded bed areas and the printable area — automatic, or at a position the host
  chose; a tower that can't be placed is an error; the placed tower is reported in the
  statistics;
- printable areas that don't start at 0, 0 (centre-origin beds): footprints and the tower use the
  printable area's real bounds instead of 0…size.
Ordinary single-material slices on beds starting at 0, 0 are unchanged.
"""
import sys
p = sys.argv[1]
s = open(p).read()
def rep(old, new, count=1):
    global s
    n = s.count(old)
    assert n == count, (n, old[:100])
    s = s.replace(old, new)

rep('#include "libslic3r/TriangleSelector.hpp"\n',
    '#include "libslic3r/TriangleSelector.hpp"\n#include "libslic3r/ClipperUtils.hpp"\n#include "libslic3r/Geometry/ConvexHull.hpp"\n#include "libslic3r/CustomGCode.hpp"\n')

# ---- 1. inputs -------------------------------------------------------------------------------
rep("""    // Spoolroom model contract 1: region settings of a part or modifier volume.
    nlohmann::json config = nlohmann::json::object();
};""", """    // Spoolroom model contract 1: region settings of a part or modifier volume.
    nlohmann::json config = nlohmann::json::object();
    // Spoolroom model contract 2: material slot (extruder, 1-based) of a part; 0 = the object's.
    int extruder_id = 0;
};

// Spoolroom model contract 2: per-plate colour changes and prime tower placement.
struct SpoolroomColorChange {
    double z = 0;
    int slot = 1;
    std::string color;
};
struct SpoolroomPlateInput {
    std::vector<SpoolroomColorChange> color_changes;
    bool tower_fixed = false;
    double tower_x = 0;
    double tower_y = 0;
};""")
rep("""    std::vector<ProjectModifierVolumeInput> modifier_volumes;
};""", """    std::vector<ProjectModifierVolumeInput> modifier_volumes;
    std::map<std::string, SpoolroomPlateInput> spoolroom_plates;
};""")
rep("""    std::string bed_shape = "rectangle";""", """    std::string bed_shape = "rectangle";
    // Spoolroom model contract 2: the plate being sliced (set by build_project_plate_model).
    bool spoolroom_tower_fixed = false;
    double spoolroom_tower_x = 0;
    double spoolroom_tower_y = 0;""")

# ---- 2. plates: optional "spoolroom" block -----------------------------------------------------
rep("""        if (!reject_unknown_keys(plate, {"id", "label", "index"}, "project plate", error))
            return false;""", """        if (!reject_unknown_keys(plate, {"id", "label", "index", "spoolroom"}, "project plate", error))
            return false;""")
rep("""        if (!plate_ids.insert(id).second) {
            error = "project manifest contains a duplicate plate id: " + id;
            return false;
        }
        result.plate_ids.push_back(std::move(id));""", r'''        if (!plate_ids.insert(id).second) {
            error = "project manifest contains a duplicate plate id: " + id;
            return false;
        }
        if (plate.contains("spoolroom")) {
            const auto& sp = plate.at("spoolroom");
            SpoolroomPlateInput parsed_plate;
            if (!sp.is_object() || !reject_unknown_keys(sp, {"colorChanges", "primeTower"}, "plate.spoolroom", error)) {
                if (error.empty()) error = "plate.spoolroom must be an object";
                return false;
            }
            if (sp.contains("colorChanges")) {
                const auto& changes = sp.at("colorChanges");
                if (!changes.is_array() || changes.size() > 256) {
                    error = "plate.spoolroom.colorChanges must be an array of at most 256 changes";
                    return false;
                }
                double last_z = 0;
                for (const auto& change : changes) {
                    SpoolroomColorChange c;
                    std::uint32_t slot = 0;
                    if (!change.is_object() || !reject_unknown_keys(change, {"z", "slot", "color"}, "colorChanges item", error)
                        || !change.contains("z") || !change.contains("slot") || !change.contains("color")
                        || !project_number(change.at("z"), c.z, "colorChanges.z", error)
                        || !project_uint32(change.at("slot"), slot, "colorChanges.slot", error)
                        || !change.at("color").is_string()) {
                        if (error.empty()) error = "colorChanges items need z, slot and color";
                        return false;
                    }
                    c.slot = static_cast<int>(slot);
                    c.color = change.at("color").get<std::string>();
                    const bool hex = c.color.size() == 7 && c.color[0] == '#'
                        && std::all_of(c.color.begin() + 1, c.color.end(), [](char ch) { return std::isxdigit(static_cast<unsigned char>(ch)) != 0; });
                    if (c.z <= last_z || c.z > 10000 || c.slot < 1 || c.slot > 15 || !hex) {
                        error = "colorChanges: heights must increase above 0, slots be 1-15 and colours #RRGGBB";
                        return false;
                    }
                    last_z = c.z;
                    parsed_plate.color_changes.push_back(std::move(c));
                }
            }
            if (sp.contains("primeTower")) {
                const auto& tower = sp.at("primeTower");
                if (!tower.is_object() || !reject_unknown_keys(tower, {"placement", "x", "y"}, "primeTower", error)
                    || !tower.contains("placement") || !tower.at("placement").is_string()) {
                    if (error.empty()) error = "primeTower needs a placement";
                    return false;
                }
                const std::string placement = tower.at("placement").get<std::string>();
                if (placement == "fixed") {
                    if (!tower.contains("x") || !tower.contains("y")
                        || !project_number(tower.at("x"), parsed_plate.tower_x, "primeTower.x", error)
                        || !project_number(tower.at("y"), parsed_plate.tower_y, "primeTower.y", error)) {
                        if (error.empty()) error = "a fixed prime tower needs x and y";
                        return false;
                    }
                    parsed_plate.tower_fixed = true;
                } else if (placement != "auto" || tower.contains("x") || tower.contains("y")) {
                    error = "primeTower.placement must be auto, or fixed with x and y";
                    return false;
                }
            }
            result.spoolroom_plates[id] = std::move(parsed_plate);
        }
        result.plate_ids.push_back(std::move(id));''')

# ---- 3. part volumes: material slot ---------------------------------------------------------------
rep("""            if (!reject_unknown_keys(modifier, {"id", "meshId", "role", "objectId", "plateId", "transform", "config"},""",
    """            if (!reject_unknown_keys(modifier, {"id", "meshId", "role", "objectId", "plateId", "transform", "config", "extruderId"},""")
rep("""                if (!parse_spoolroom_config(modifier.at("config"), SpoolroomScope::Region, "modifierVolume.config", parsed.config, error))
                    return false;
            }""", """                if (!parse_spoolroom_config(modifier.at("config"), SpoolroomScope::Region, "modifierVolume.config", parsed.config, error))
                    return false;
            }
            if (modifier.contains("extruderId")) {
                std::uint32_t slot = 0;
                if (!project_uint32(modifier.at("extruderId"), slot, "modifierVolume.extruderId", error))
                    return false;
                if (parsed.role != "part" || slot < 1 || slot > 15) {
                    error = "modifierVolume.extruderId (1-15) is only accepted for part volumes";
                    return false;
                }
                parsed.extruder_id = static_cast<int>(slot);
            }""")
rep("""                    if (volume_type == Slic3r::ModelVolumeType::MODEL_PART
                        && !apply_spoolroom_facets(session, *mesh_input, *volume, error))
                        return ONESLICER_ERR_VALIDATION;""", """                    if (volume_type == Slic3r::ModelVolumeType::MODEL_PART
                        && !apply_spoolroom_facets(session, *mesh_input, *volume, error))
                        return ONESLICER_ERR_VALIDATION;
                    if (volume_type == Slic3r::ModelVolumeType::MODEL_PART && modifier.extruder_id > 0)
                        volume->config.set("extruder", modifier.extruder_id);""")

# ---- 4. material painting ------------------------------------------------------------------------
rep("""            if ((attribute.semantic != "support" && attribute.semantic != "seam")
                || attribute.format != "u8" || attribute.domain != "triangle") {
                record_error(*session, "this engine accepts support and seam face attributes (u8, one per triangle) only");
                return ONESLICER_ERR_UNSUPPORTED;
            }""", """            if ((attribute.semantic != "support" && attribute.semantic != "seam" && attribute.semantic != "material-slot")
                || attribute.format != "u8" || attribute.domain != "triangle") {
                record_error(*session, "this engine accepts support, seam and material-slot face attributes (u8, one per triangle) only");
                return ONESLICER_ERR_UNSUPPORTED;
            }
            // material-slot: 0 = the volume's own slot, 1-15 = that slot.
            const std::uint8_t max_value = attribute.semantic == "material-slot" ? 15 : 2;""")
rep("""                if (object_blob[attribute.offset + i] > 2) {
                    record_error(*session, "face attribute values must be 0, 1 or 2: " + mesh.id);""", """                if (object_blob[attribute.offset + i] > max_value) {
                    record_error(*session, "face attribute values must be 0-" + std::to_string(int(max_value)) + ": " + mesh.id);""")
rep("""            selector.set_facet(int(i), values[i] == 1 ? Slic3r::EnforcerBlockerType::ENFORCER : Slic3r::EnforcerBlockerType::BLOCKER);
            any = true;
        }
        if (!any) continue;
        if (attribute.semantic == "support") volume.supported_facets.set(selector);
        else volume.seam_facets.set(selector);""", """            if (attribute.semantic == "material-slot")
                selector.set_facet(int(i), static_cast<Slic3r::EnforcerBlockerType>(values[i]));
            else
                selector.set_facet(int(i), values[i] == 1 ? Slic3r::EnforcerBlockerType::ENFORCER : Slic3r::EnforcerBlockerType::BLOCKER);
            any = true;
        }
        if (!any) continue;
        if (attribute.semantic == "support") volume.supported_facets.set(selector);
        else if (attribute.semantic == "material-slot") volume.mmu_segmentation_facets.set(selector);
        else volume.seam_facets.set(selector);""")

# ---- 5. plate: colour changes and tower placement mode ---------------------------------------------
rep("""    if (model.objects.empty()) {
        error = "selected project plate contains no objects";
        return ONESLICER_ERR_EMPTY_INPUT;
    }
    return ONESLICER_OK;
}""", """    if (model.objects.empty()) {
        error = "selected project plate contains no objects";
        return ONESLICER_ERR_EMPTY_INPUT;
    }
    session.spoolroom_tower_fixed = false;
    const auto spoolroom_plate = manifest.spoolroom_plates.find(plate_id);
    if (spoolroom_plate != manifest.spoolroom_plates.end()) {
        session.spoolroom_tower_fixed = spoolroom_plate->second.tower_fixed;
        session.spoolroom_tower_x = spoolroom_plate->second.tower_x;
        session.spoolroom_tower_y = spoolroom_plate->second.tower_y;
        if (!spoolroom_plate->second.color_changes.empty()) {
            // OrcaSlicer's "change filament at this layer": tool changes on a plate printed with one
            // filament (MultiAsSingle). With manual_filament_change they become the printer's own
            // change_filament_gcode (e.g. M600) without T commands.
            Slic3r::CustomGCode::Info info;
            info.mode = Slic3r::CustomGCode::MultiAsSingle;
            for (const auto& change : spoolroom_plate->second.color_changes) {
                Slic3r::CustomGCode::Item item;
                item.print_z = change.z;
                item.type = Slic3r::CustomGCode::ToolChange;
                item.extruder = change.slot;
                item.color = change.color;
                info.gcodes.push_back(std::move(item));
            }
            model.plates_custom_gcodes[model.curr_plate_index] = std::move(info);
        }
    }
    return ONESLICER_OK;
}

// ---- Spoolroom model contract 2 ------------------------------------------------------------------
// Slots must name configured filaments (OrcaSlicer would otherwise fall back silently).
static bool spoolroom_check_slots(const Slic3r::Model& model, const Slic3r::DynamicPrintConfig& config, std::string& error) {
    const auto* colours = config.option<Slic3r::ConfigOptionStrings>("filament_colour");
    const int filaments = colours ? static_cast<int>(colours->values.size()) : 1;
    auto slot_ok = [&](const Slic3r::ModelConfig& c) {
        const auto* e = c.option("extruder");
        return !e || e->getInt() <= filaments;
    };
    for (const auto& item : model.get_curr_plate_custom_gcodes().gcodes)
        if (item.type == Slic3r::CustomGCode::ToolChange && (item.extruder > filaments || filaments < 2)) {
            error = "colour change to slot " + std::to_string(item.extruder) + " needs at least that many filaments (" + std::to_string(filaments) + " configured)";
            return false;
        }
    for (const auto* object : model.objects) {
        if (!slot_ok(object->config)) {
            error = "material slot of " + object->name + " is above the " + std::to_string(filaments) + " configured filament(s)";
            return false;
        }
        for (const auto* volume : object->volumes) {
            if (!slot_ok(volume->config)) {
                error = "material slot of a part of " + object->name + " is above the " + std::to_string(filaments) + " configured filament(s)";
                return false;
            }
            if (volume->is_mm_painted()) {
                if (filaments < 2) {
                    error = "material painting on " + object->name + " needs at least two filaments";
                    return false;
                }
                const auto& used = volume->mmu_segmentation_facets.get_data().used_states;
                for (std::size_t slot = std::size_t(filaments) + 1; slot < used.size(); ++slot)
                    if (used[slot]) {
                        error = "material painting on " + object->name + " uses slot " + std::to_string(slot) + " of " + std::to_string(filaments);
                        return false;
                    }
            }
        }
    }
    return true;
}

// The printable rectangle in printer coordinates (centre-origin beds included).
static void spoolroom_bed_rect(const OrcSession& session, double& x0, double& y0, double& x1, double& y1) {
    Slic3r::Vec2d a, b;
    std::size_t n = 0;
    if (session.bed_shape != "circle" && native_printable_area_bounds(session.config, a, b, n)) {
        x0 = a.x(); y0 = a.y(); x1 = b.x(); y1 = b.y();
        return;
    }
    const double hw = session.bed_shape == "circle" ? session.bed_cx / std::sqrt(2.) : session.bed_cx;
    const double hh = session.bed_shape == "circle" ? session.bed_cy / std::sqrt(2.) : session.bed_cy;
    x0 = session.bed_cx - hw; y0 = session.bed_cy - hh; x1 = session.bed_cx + hw; y1 = session.bed_cy + hh;
}

// Places the prime tower by its real first-layer footprint (tower, brim, stabilisation cone,
// rotation) after slicing: clear of every object's real first layer (supports included) grown by
// its brim and a clearance, outside excluded bed areas, inside the printable area. A fixed
// position is checked, never moved. Returns false with a reason when the tower can't be placed.
static bool spoolroom_place_prime_tower(OrcSession& session, Slic3r::Print& print, Slic3r::Model& model,
                                        Slic3r::DynamicPrintConfig& config, std::string& error) {
    if (!print.has_wipe_tower()) return true;
    const Slic3r::Points corners = print.first_layer_wipe_tower_corners(true);
    if (corners.empty()) return true; // no tool change on this plate: no tower
    const double cur_x = print.config().wipe_tower_x.get_at(0);
    const double cur_y = print.config().wipe_tower_y.get_at(0);
    Slic3r::Polygon shape = Slic3r::Geometry::convex_hull(corners);
    shape.translate(-Slic3r::scaled<coord_t>(cur_x), -Slic3r::scaled<coord_t>(cur_y));
    const Slic3r::BoundingBox sb = shape.bounding_box();

    double bx0, by0, bx1, by1;
    spoolroom_bed_rect(session, bx0, by0, bx1, by1);
    double brim = 0;
    for (const Slic3r::PrintObject* object : print.objects())
        if (object->config().brim_type.value != Slic3r::btNoBrim)
            brim = std::max(brim, object->config().brim_width.value);
    const double clearance = 2.0 + brim;
    // Every object's real first layer, supports included (as Print::first_layer_islands()).
    Slic3r::Polygons islands;
    for (const Slic3r::PrintObject* object : print.objects()) {
        Slic3r::Polygons object_islands;
        if (!object->layers().empty())
            for (const Slic3r::ExPolygon& expoly : object->layers().front()->lslices)
                object_islands.push_back(expoly.contour);
        if (!object->support_layers().empty()) {
            const Slic3r::SupportLayer* support = object->support_layers().front();
            support->support_fills.polygons_covered_by_spacing(object_islands, float(SCALED_EPSILON));
            for (const Slic3r::ExPolygon& expoly : support->lslices)
                object_islands.push_back(expoly.contour);
        }
        for (const Slic3r::PrintInstance& instance : object->instances())
            for (const Slic3r::Polygon& poly : object_islands) {
                islands.push_back(poly);
                islands.back().translate(instance.shift);
            }
    }
    Slic3r::Polygons obstacles = Slic3r::offset(islands, float(scale_(clearance)));
    if (const auto* excluded = session.config.option<Slic3r::ConfigOptionPoints>("bed_exclude_area")) {
        Slic3r::Points pts;
        for (const auto& v : excluded->values) pts.emplace_back(Slic3r::scaled<coord_t>(v.x()), Slic3r::scaled<coord_t>(v.y()));
        if (pts.size() >= 3) obstacles.push_back(Slic3r::Geometry::convex_hull(pts));
    }
    std::vector<Slic3r::BoundingBox> boxes;
    for (const auto& o : obstacles) boxes.push_back(o.bounding_box());

    const double sw = Slic3r::unscale<double>(sb.max.x() - sb.min.x()), sd = Slic3r::unscale<double>(sb.max.y() - sb.min.y());
    enum class Why { Fits, Bed, Object };
    double inset = 0; // grows when the skirt around objects and tower would leave the bed
    auto test = [&](double x, double y) {
        const double ax0 = x + Slic3r::unscale<double>(sb.min.x()), ay0 = y + Slic3r::unscale<double>(sb.min.y());
        if (ax0 < bx0 + inset - 1e-6 || ay0 < by0 + inset - 1e-6 || ax0 + sw > bx1 - inset + 1e-6 || ay0 + sd > by1 - inset + 1e-6) return Why::Bed;
        Slic3r::BoundingBox moved_box = sb;
        moved_box.translate(Slic3r::scaled<coord_t>(x), Slic3r::scaled<coord_t>(y));
        Slic3r::Polygons candidate{ shape };
        candidate.front().translate(Slic3r::scaled<coord_t>(x), Slic3r::scaled<coord_t>(y));
        for (std::size_t i = 0; i < obstacles.size(); ++i)
            if (boxes[i].overlap(moved_box) && !Slic3r::intersection(candidate, Slic3r::Polygons{ obstacles[i] }).empty())
                return Why::Object;
        return Why::Fits;
    };
    char size[96];
    std::snprintf(size, sizeof size, "%.1f x %.1f mm", sw, sd);
    double x = cur_x, y = cur_y;
    for (int round = 0; round < 4; ++round) {
        if (session.spoolroom_tower_fixed) {
            x = session.spoolroom_tower_x;
            y = session.spoolroom_tower_y;
            const Why why = test(x, y);
            if (why != Why::Fits) {
                error = std::string("the prime tower (") + size + " with its brim) at the chosen position "
                    + (why == Why::Bed ? "leaves the printable area" + std::string(inset > 0 ? " with the skirt around it" : "")
                                       : "overlaps an object, its brim or an excluded area");
                return false;
            }
        } else if (test(x, y) != Why::Fits) {
            // Nearest free position to the engine's default, on a 1 mm grid.
            const double lo_x = bx0 + inset - Slic3r::unscale<double>(sb.min.x()), hi_x = bx1 - inset - Slic3r::unscale<double>(sb.min.x()) - sw;
            const double lo_y = by0 + inset - Slic3r::unscale<double>(sb.min.y()), hi_y = by1 - inset - Slic3r::unscale<double>(sb.min.y()) - sd;
            std::vector<std::pair<double, std::pair<double, double>>> candidates;
            for (double cx = std::ceil(lo_x); cx <= hi_x; cx += 1.0)
                for (double cy = std::ceil(lo_y); cy <= hi_y; cy += 1.0)
                    candidates.push_back({ (cx - cur_x) * (cx - cur_x) + (cy - cur_y) * (cy - cur_y), { cx, cy } });
            std::sort(candidates.begin(), candidates.end());
            bool found = false;
            for (const auto& c : candidates)
                if (test(c.second.first, c.second.second) == Why::Fits) {
                    x = c.second.first; y = c.second.second; found = true;
                    break;
                }
            if (!found) {
                error = std::string("the prime tower (") + size + " with its brim) doesn't fit on the plate beside the objects"
                    + (inset > 0 ? " and inside the skirt" : "") + "; move the objects closer together, or reduce the tower width or purge volumes";
                return false;
            }
        }
        if (x != print.config().wipe_tower_x.get_at(0) || y != print.config().wipe_tower_y.get_at(0)) {
            config.option<Slic3r::ConfigOptionFloats>("wipe_tower_x", true)->values = { x };
            config.option<Slic3r::ConfigOptionFloats>("wipe_tower_y", true)->values = { y };
            print.apply(model, config);   // invalidates only the skirt/brim and G-code steps
            print.process();
        }
        // Verify what will be printed: the tower (with brim) and the skirt around everything.
        Slic3r::Polygons printed = print.skirt().polygons_covered_by_width();
        printed.push_back(Slic3r::Geometry::convex_hull(print.first_layer_wipe_tower_corners(true)));
        const Slic3r::BoundingBox extent = Slic3r::get_extents(printed);
        const double over = std::max({ bx0 - Slic3r::unscale<double>(extent.min.x()), by0 - Slic3r::unscale<double>(extent.min.y()),
                                       Slic3r::unscale<double>(extent.max.x()) - bx1, Slic3r::unscale<double>(extent.max.y()) - by1, 0.0 });
        if (over <= 1e-3) return true;
        inset += over + 0.5;
    }
    error = std::string("the prime tower (") + size + ") and the skirt around it can't be kept inside the printable area";
    return false;
}""")

# ---- 6. slicing: slots, fixed tower, placement after processing ------------------------------------
rep("""        clamp_wipe_tower_to_bed(
            session.config,
            model,
            2.0 * session.bed_cx,
            2.0 * session.bed_cy
        );""", """        if (session.spoolroom_tower_fixed) {
            session.config.option<Slic3r::ConfigOptionFloats>("wipe_tower_x", true)->values = { session.spoolroom_tower_x };
            session.config.option<Slic3r::ConfigOptionFloats>("wipe_tower_y", true)->values = { session.spoolroom_tower_y };
        } else {
            clamp_wipe_tower_to_bed(
                session.config,
                model,
                2.0 * session.bed_cx,
                2.0 * session.bed_cy
            );
        }
        {
            std::string slot_error;
            if (!spoolroom_check_slots(model, session.config, slot_error)) {
                record_error(session, slot_error);
                return ONESLICER_ERR_VALIDATION;
            }
        }""")
rep("""            print.process();
            throw_if_cancelled(operation);
        } catch (const Slic3r::CanceledException&) {""", """            print.process();
            throw_if_cancelled(operation);
            std::string tower_error;
            if (!spoolroom_place_prime_tower(session, print, model, session.config, tower_error)) {
                record_error(session, tower_error);
                return ONESLICER_ERR_VALIDATION;
            }
            throw_if_cancelled(operation);
        } catch (const Slic3r::CanceledException&) {""")

# ---- 7. centre-origin beds: real printable bounds ---------------------------------------------------
rep("""    const double min_x = session.bed_cx - half_w;
    const double min_y = session.bed_cy - half_h;
    const double max_x = session.bed_cx + half_w;
    const double max_y = session.bed_cy + half_h;""", """    double min_x = session.bed_cx - half_w;
    double min_y = session.bed_cy - half_h;
    double max_x = session.bed_cx + half_w;
    double max_y = session.bed_cy + half_h;
    // Spoolroom model contract 2: a rectangular printable area's real bounds (centre-origin beds).
    spoolroom_bed_rect(session, min_x, min_y, max_x, max_y);""")
# spoolroom_bed_rect is defined after this check: declare it first.
rep("""static void clamp_wipe_tower_to_bed(
    Slic3r::DynamicPrintConfig& config,
    const Slic3r::Model& model,
    double bed_x,
    double bed_y
);""", """static void clamp_wipe_tower_to_bed(
    Slic3r::DynamicPrintConfig& config,
    const Slic3r::Model& model,
    double bed_x,
    double bed_y
);
static void spoolroom_bed_rect(const OrcSession& session, double& x0, double& y0, double& x1, double& y1);""")
# The provisional (pre-slice) tower position: inside the real printable bounds.
rep("""    if (x + margin + size > bed_x) x = bed_x - size - margin;
    else if (x < margin)           x = margin;
    if (y + margin + size > bed_y) y = bed_y - size - margin;
    else if (y < margin)           y = margin;
    // A tower wider than the bed itself can't be satisfied; keep the origin on
    // the bed rather than hand the engine a negative coordinate.
    if (x < 0) x = 0;
    if (y < 0) y = 0;""", """    // Spoolroom model contract 2: the printable area's real bounds (centre-origin beds).
    double lo_x = 0, lo_y = 0;
    {
        Slic3r::Vec2d a, b;
        std::size_t n = 0;
        if (native_printable_area_bounds(config, a, b, n)) { lo_x = a.x(); lo_y = a.y(); bed_x = b.x(); bed_y = b.y(); }
    }
    if (x + margin + size > bed_x) x = bed_x - size - margin;
    else if (x < lo_x + margin)    x = lo_x + margin;
    if (y + margin + size > bed_y) y = bed_y - size - margin;
    else if (y < lo_y + margin)    y = lo_y + margin;
    // A tower wider than the bed itself can't be satisfied; keep the origin on
    // the bed (the real placement after slicing reports it).
    if (x < lo_x) x = lo_x;
    if (y < lo_y) y = lo_y;""")

# ---- 8. statistics: the placed tower ------------------------------------------------------------------
rep("""    result["printingExtruders"] = nlohmann::json::array();""", """    if (print.has_wipe_tower()) {
        const Slic3r::Points corners = print.first_layer_wipe_tower_corners(true);
        if (!corners.empty()) {
            nlohmann::json footprint = nlohmann::json::array();
            for (const auto& pt : Slic3r::Geometry::convex_hull(corners).points)
                footprint.push_back({ Slic3r::unscale<double>(pt.x()), Slic3r::unscale<double>(pt.y()) });
            const auto& wt = print.wipe_tower_data();
            result["spoolroomPrimeTower"] = {
                {"x", config.wipe_tower_x.get_at(0)}, {"y", config.wipe_tower_y.get_at(0)},
                {"rotation", config.wipe_tower_rotation_angle.value}, {"width", config.prime_tower_width.value},
                {"depth", wt.depth}, {"height", wt.height}, {"brimWidth", wt.brim_width},
                {"toolChanges", wt.number_of_toolchanges}, {"footprint", footprint},
            };
        }
    }
    result["printingExtruders"] = nlohmann::json::array();""")

# ---- 9. capabilities -----------------------------------------------------------------------------------
rep('''"faceAttributeSemantics":{"triangle":["support","seam"],"brepFace":[]}''', '''"faceAttributeSemantics":{"triangle":["support","seam","material-slot"],"brepFace":[]}''')
rep('''"spoolroom.model.v1":"supported"''', '''"spoolroom.model.v1":"supported","spoolroom.model.v2":"supported"''')

open(p, "w").write(s)
print("patched (contract 2)", p)
