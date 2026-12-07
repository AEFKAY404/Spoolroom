"""Applies Spoolroom's model-contract extension to OrcaWasm's bridge/slicer.cpp (idempotence: run on the pristine file)."""
import sys
p = sys.argv[1]
s = open(p).read()
def rep(old, new, count=1):
    global s
    n = s.count(old)
    assert n == count, (n, old[:80])
    s = s.replace(old, new)

# ---- 1. structs ---------------------------------------------------------------------------
rep("""struct ProjectObjectInput {
    std::string id;
    std::string mesh_id;
    std::string label;
    int extruder_id = 0;
};""", """// Spoolroom model contract 1: a height range [min, max) with region settings (+ layer_height).
struct ProjectLayerRangeInput {
    double min = 0;
    double max = 0;
    nlohmann::json config = nlohmann::json::object();
};

struct ProjectObjectInput {
    std::string id;
    std::string mesh_id;
    std::string label;
    int extruder_id = 0;
    // Spoolroom model contract 1 (all optional): object-scope settings, height ranges and a
    // manual layer-height profile (z, h pairs in object coordinates, z = 0 at the object's bottom).
    nlohmann::json config = nlohmann::json::object();
    std::vector<ProjectLayerRangeInput> layer_ranges;
    std::vector<double> layer_height_profile;
};""")
rep("""struct ProjectModifierVolumeInput {
    std::string id;
    std::string mesh_id;
    std::string role;
    std::string object_id;
    std::string plate_id;
    std::array<double, 16> matrix{};
};""", """struct ProjectModifierVolumeInput {
    std::string id;
    std::string mesh_id;
    std::string role;
    std::string object_id;
    std::string plate_id;
    std::array<double, 16> matrix{};
    // Spoolroom model contract 1: region settings of a part or modifier volume.
    nlohmann::json config = nlohmann::json::object();
};""")

# ---- 2. helpers before the parser -----------------------------------------------------------
rep("""static bool parse_project_manifest(const uint8_t* manifest_data,""", r'''// ---- Spoolroom model contract 1 --------------------------------------------------------------
// Precedence, lowest first (OrcaSlicer's own): process profile < object config < height range
// (inside its Z interval) < part/modifier volume config (inside the volume; for overlapping
// modifiers the later one in modifierVolumes wins). Every key is checked against the scope
// OrcaSlicer applies it at; anything else is rejected, never ignored.
enum class SpoolroomScope { Object, Region, Range };

static bool spoolroom_key_allowed(const std::string& key, SpoolroomScope scope) {
    static const Slic3r::PrintObjectConfig object_keys;
    static const Slic3r::PrintRegionConfig region_keys;
    // Multi-material assignment is a later milestone: no per-scope extruder/filament choice.
    if (key == "extruder" || key.find("_filament") != std::string::npos || key.find("filament_") == 0)
        return false;
    if (scope == SpoolroomScope::Range && key == "layer_height")
        return true;
    if (region_keys.has(key))
        return true;
    return scope == SpoolroomScope::Object && object_keys.has(key);
}

static bool parse_spoolroom_config(const nlohmann::json& value, SpoolroomScope scope,
                                   const char* field, nlohmann::json& out, std::string& error) {
    if (!value.is_object() || value.size() > 256) {
        error = std::string(field) + " must be an object with at most 256 settings";
        return false;
    }
    for (auto it = value.begin(); it != value.end(); ++it) {
        if (!spoolroom_key_allowed(it.key(), scope)) {
            error = std::string(field) + ": " + it.key() + " can't be set at this scope";
            return false;
        }
        const auto& v = it.value();
        if (!(v.is_string() || v.is_number() || v.is_boolean()) || (v.is_string() && v.get<std::string>().size() > 4096)) {
            error = std::string(field) + "." + it.key() + " must be a string, number or boolean";
            return false;
        }
        // Parse now so a bad value fails validation instead of the slice.
        try {
            Slic3r::DynamicPrintConfig probe;
            probe.set_deserialize_strict(it.key(), json_val_to_string(v));
        } catch (const std::exception& exception) {
            error = std::string(field) + "." + it.key() + " is invalid: " + exception.what();
            return false;
        }
    }
    out = value;
    return true;
}

static void apply_spoolroom_config(Slic3r::ModelConfig& target, const nlohmann::json& config) {
    if (!config.is_object() || config.empty())
        return;
    Slic3r::DynamicPrintConfig values;
    for (auto it = config.begin(); it != config.end(); ++it)
        values.set_deserialize_strict(it.key(), json_val_to_string(it.value()));
    target.apply(values);
}

static bool parse_project_manifest(const uint8_t* manifest_data,''')

# json_val_to_string is defined later in the file; forward-declare it.
rep("""struct ProjectFaceAttributeInput {""", """static std::string json_val_to_string(const nlohmann::json& v);

struct ProjectFaceAttributeInput {""")

# ---- 3. face attributes: only support/seam, u8, values checked when building -------------------
# (parser unchanged: it already validates semantic, domain, storage and ranges)

# ---- 4. objects: new optional keys ----------------------------------------------------------
rep("""        if (!reject_unknown_keys(object, {"id", "meshId", "label", "extruderId"}, "project object", error))
            return false;""", """        if (!reject_unknown_keys(object, {"id", "meshId", "label", "extruderId", "config", "layerRanges", "layerHeightProfile"}, "project object", error))
            return false;""")
rep("""            parsed.extruder_id = static_cast<int>(extruder_id);
        }
        result.objects.push_back(std::move(parsed));""", r'''            parsed.extruder_id = static_cast<int>(extruder_id);
        }
        if (object.contains("config")
            && !parse_spoolroom_config(object.at("config"), SpoolroomScope::Object, "object.config", parsed.config, error))
            return false;
        if (object.contains("layerRanges")) {
            const auto& ranges = object.at("layerRanges");
            if (!ranges.is_array() || ranges.size() > 100) {
                error = "object.layerRanges must be an array of at most 100 ranges";
                return false;
            }
            for (const auto& range : ranges) {
                ProjectLayerRangeInput r;
                if (!range.is_object() || !reject_unknown_keys(range, {"min", "max", "config"}, "object.layerRanges item", error)
                    || !range.contains("min") || !range.contains("max") || !range.contains("config")
                    || !project_number(range.at("min"), r.min, "layerRanges.min", error)
                    || !project_number(range.at("max"), r.max, "layerRanges.max", error)) {
                    if (error.empty()) error = "object.layerRanges items need min, max and config";
                    return false;
                }
                if (r.min < 0 || r.max <= r.min || r.max > 10000) {
                    error = "object.layerRanges: each range needs 0 <= min < max <= 10000 mm";
                    return false;
                }
                if (!parse_spoolroom_config(range.at("config"), SpoolroomScope::Range, "layerRanges.config", r.config, error))
                    return false;
                for (const auto& other : parsed.layer_ranges) {
                    if (r.min < other.max - 1e-6 && other.min < r.max - 1e-6) {
                        error = "object.layerRanges must not overlap";
                        return false;
                    }
                }
                parsed.layer_ranges.push_back(std::move(r));
            }
        }
        if (object.contains("layerHeightProfile")) {
            const auto& profile = object.at("layerHeightProfile");
            if (!profile.is_array() || profile.size() < 4 || profile.size() > 40000 || (profile.size() & 1) != 0) {
                error = "object.layerHeightProfile must be an even-length array of z, height pairs (2 to 20000 pairs)";
                return false;
            }
            double last_z = -1;
            for (std::size_t i = 0; i < profile.size(); i += 2) {
                double z = 0, h = 0;
                if (!project_number(profile[i], z, "layerHeightProfile z", error)
                    || !project_number(profile[i + 1], h, "layerHeightProfile height", error))
                    return false;
                if (z < 0 || z <= last_z || h <= 0 || h > 10) {
                    error = "object.layerHeightProfile: z must increase from 0 and heights must be positive";
                    return false;
                }
                last_z = z;
                parsed.layer_height_profile.push_back(z);
                parsed.layer_height_profile.push_back(h);
            }
            if (parsed.layer_height_profile.front() != 0) {
                error = "object.layerHeightProfile must start at z = 0";
                return false;
            }
        }
        result.objects.push_back(std::move(parsed));''')

# ---- 5. volumes: roles and config ------------------------------------------------------------
rep("""            if (!reject_unknown_keys(modifier, {"id", "meshId", "role", "objectId", "plateId", "transform"},
                                     "project modifier volume", error))
                return false;""", """            if (!reject_unknown_keys(modifier, {"id", "meshId", "role", "objectId", "plateId", "transform", "config"},
                                     "project modifier volume", error))
                return false;""")
rep("""            if (!modifier.at("role").is_string()) {
                error = "modifierVolume.role must be support-enforcer or support-blocker";
                return false;
            }
            parsed.role = modifier.at("role").get<std::string>();
            if (parsed.role != "support-enforcer" && parsed.role != "support-blocker") {
                error = "modifierVolume.role must be support-enforcer or support-blocker";
                return false;
            }""", """            static const char* role_error = "modifierVolume.role must be part, negative-volume, modifier, support-enforcer or support-blocker";
            if (!modifier.at("role").is_string()) {
                error = role_error;
                return false;
            }
            parsed.role = modifier.at("role").get<std::string>();
            if (parsed.role != "support-enforcer" && parsed.role != "support-blocker" && parsed.role != "part"
                && parsed.role != "negative-volume" && parsed.role != "modifier") {
                error = role_error;
                return false;
            }
            if (modifier.contains("config")) {
                if (parsed.role != "part" && parsed.role != "modifier") {
                    error = "modifierVolume.config is only accepted for part and modifier volumes";
                    return false;
                }
                if (!parse_spoolroom_config(modifier.at("config"), SpoolroomScope::Region, "modifierVolume.config", parsed.config, error))
                    return false;
            }""")

# ---- 6. set_objects: accept support/seam u8 triangle attributes --------------------------------
rep("""        if (mesh.has_face_attributes) {
            record_error(*session, "OrcaSlicer does not implement project face attributes");
            return ONESLICER_ERR_UNSUPPORTED;
        }""", """        for (const auto& attribute : mesh.face_attributes) {
            if ((attribute.semantic != "support" && attribute.semantic != "seam")
                || attribute.format != "u8" || attribute.domain != "triangle") {
                record_error(*session, "this engine accepts support and seam face attributes (u8, one per triangle) only");
                return ONESLICER_ERR_UNSUPPORTED;
            }
            // One byte per triangle of the binary STL: 0 none, 1 enforce/prefer, 2 block/avoid.
            const std::uint8_t* stl = object_blob + mesh.offset;
            const std::uint32_t triangles = mesh.length >= 84
                ? (std::uint32_t(stl[80]) | std::uint32_t(stl[81]) << 8 | std::uint32_t(stl[82]) << 16 | std::uint32_t(stl[83]) << 24) : 0;
            if (mesh.length != 84 + std::uint64_t(triangles) * 50 || attribute.length != triangles) {
                record_error(*session, "a face attribute needs one value per triangle of a binary STL mesh: " + mesh.id);
                return ONESLICER_ERR_VALIDATION;
            }
            for (std::uint32_t i = 0; i < attribute.length; ++i) {
                if (object_blob[attribute.offset + i] > 2) {
                    record_error(*session, "face attribute values must be 0, 1 or 2: " + mesh.id);
                    return ONESLICER_ERR_VALIDATION;
                }
            }
        }""")

# ---- 7. building the model ---------------------------------------------------------------------
rep("""static oneslicer_status_t build_project_plate_model(""", r'''// Paints a volume from per-triangle values (validated in set_objects). The mesh must be the
// one the host sent, triangle for triangle: OrcaSlicer drops degenerate triangles on import,
// and painting shifted onto other faces would be wrong, so a changed count is an error.
static bool apply_spoolroom_facets(OrcSession& session, const ProjectMeshInput& mesh,
                                   Slic3r::ModelVolume& volume, std::string& error) {
    for (const auto& attribute : mesh.face_attributes) {
        if (volume.mesh().facets_count() != attribute.length) {
            error = "painted mesh " + mesh.id + " changed on import (degenerate triangles?); repair the model and paint again";
            return false;
        }
        Slic3r::TriangleSelector selector(volume.mesh());
        const std::uint8_t* values = session.project_object_blob.data() + attribute.offset;
        bool any = false;
        for (std::uint32_t i = 0; i < attribute.length; ++i) {
            if (!values[i]) continue;
            selector.set_facet(int(i), values[i] == 1 ? Slic3r::EnforcerBlockerType::ENFORCER : Slic3r::EnforcerBlockerType::BLOCKER);
            any = true;
        }
        if (!any) continue;
        if (attribute.semantic == "support") volume.supported_facets.set(selector);
        else volume.seam_facets.set(selector);
    }
    return true;
}

static oneslicer_status_t build_project_plate_model(''')

rep("""            native_instance->set_transformation(transformation);
            if (object_input->extruder_id > 0)
                object->config.set("extruder", object_input->extruder_id);
        }""", """            native_instance->set_transformation(transformation);
            if (object_input->extruder_id > 0)
                object->config.set("extruder", object_input->extruder_id);
            try {
                apply_spoolroom_config(object->config, object_input->config);
                for (const auto& range : object_input->layer_ranges) {
                    Slic3r::ModelConfig range_config;
                    apply_spoolroom_config(range_config, range.config);
                    // OrcaSlicer reads layer_height from every range (its GUI always sets one):
                    // without its own, a range keeps the object's (or the plate's) layer height.
                    if (!range_config.has("layer_height")) {
                        const Slic3r::ConfigOption* lh = object->config.option("layer_height");
                        if (!lh) lh = session.config.option("layer_height");
                        if (lh) range_config.set_key_value("layer_height", lh->clone());
                    }
                    object->layer_config_ranges[{range.min, range.max}] = range_config;
                }
            } catch (const std::exception& exception) {
                error = std::string("object settings rejected: ") + exception.what();
                return ONESLICER_ERR_CONFIG;
            }
            if (!object_input->layer_height_profile.empty())
                object->layer_height_profile.set(std::vector<double>(object_input->layer_height_profile));
            if (!object->volumes.empty() && object->volumes.front()
                && !apply_spoolroom_facets(session, *mesh_input, *object->volumes.front(), error))
                return ONESLICER_ERR_VALIDATION;
        }""")

rep("""        const Slic3r::ModelVolumeType volume_type = modifier.role == "support-enforcer"
            ? Slic3r::ModelVolumeType::SUPPORT_ENFORCER
            : Slic3r::ModelVolumeType::SUPPORT_BLOCKER;""", """        const Slic3r::ModelVolumeType volume_type =
              modifier.role == "support-enforcer" ? Slic3r::ModelVolumeType::SUPPORT_ENFORCER
            : modifier.role == "support-blocker" ? Slic3r::ModelVolumeType::SUPPORT_BLOCKER
            : modifier.role == "part" ? Slic3r::ModelVolumeType::MODEL_PART
            : modifier.role == "negative-volume" ? Slic3r::ModelVolumeType::NEGATIVE_VOLUME
            : Slic3r::ModelVolumeType::PARAMETER_MODIFIER;
        if (mesh_input->has_face_attributes && volume_type != Slic3r::ModelVolumeType::MODEL_PART) {
            error = "only printable parts can be painted: " + modifier.id;
            return ONESLICER_ERR_VALIDATION;
        }""")
rep("""                    volume->name = modifier.id;
                    volume->set_type(volume_type);
                    volume->set_transformation(modifier_transform);""", """                    volume->name = modifier.id;
                    volume->set_type(volume_type);
                    volume->set_transformation(modifier_transform);
                    try {
                        apply_spoolroom_config(volume->config, modifier.config);
                    } catch (const std::exception& exception) {
                        error = std::string("volume settings rejected: ") + exception.what();
                        return ONESLICER_ERR_CONFIG;
                    }
                    if (volume_type == Slic3r::ModelVolumeType::MODEL_PART
                        && !apply_spoolroom_facets(session, *mesh_input, *volume, error))
                        return ONESLICER_ERR_VALIDATION;""")

# ---- 8. manual layer profiles: adaptive leaves them alone; invalid ones are errors ----------------
rep("""static void apply_adaptive_layer_height(Slic3r::Print& print, float quality_factor) {
    for (Slic3r::PrintObject* obj : print.objects_mutable()) {
        const Slic3r::SlicingParameters& sp = obj->slicing_parameters();
        if (!sp.valid) continue;
        Slic3r::ModelObject* model_object = obj->model_object();""", """static void apply_adaptive_layer_height(Slic3r::Print& print, float quality_factor) {
    for (Slic3r::PrintObject* obj : print.objects_mutable()) {
        const Slic3r::SlicingParameters& sp = obj->slicing_parameters();
        if (!sp.valid) continue;
        Slic3r::ModelObject* model_object = obj->model_object();
        // A manual profile (Spoolroom model contract) wins over the automatic one.
        if (!model_object->layer_height_profile.empty()) continue;""")

rep("""        if (session.adaptive_layer_height)
            apply_adaptive_layer_height(print, session.adaptive_layer_height_quality);
        attach_progress_callback(print, session);""", """        // OrcaSlicer silently replaces a manual profile it can't use; say why instead.
        for (const Slic3r::PrintObject* object : print.objects()) {
            const auto& profile = object->model_object()->layer_height_profile.get();
            if (profile.empty()) continue;
            const Slic3r::SlicingParameters& sp = object->slicing_parameters();
            const double top = sp.object_print_z_uncompensated_max - sp.object_print_z_min;
            std::string why;
            if (!sp.valid) why = "the object's slicing parameters are invalid";
            else if (std::abs(profile[profile.size() - 2] - top) > 1e-3)
                why = "it must end at the object's top (" + std::to_string(top) + " mm)";
            else if (std::abs(profile[1] - sp.first_object_layer_height) > 1e-9)
                why = "its first height must be the first layer height (" + std::to_string(sp.first_object_layer_height) + " mm)";
            else for (std::size_t i = 3; i < profile.size(); i += 2)
                if (profile[i] < sp.min_layer_height - 1e-9 || profile[i] > sp.max_layer_height + 1e-9) {
                    why = "heights must stay within the printer's " + std::to_string(sp.min_layer_height) + "–" + std::to_string(sp.max_layer_height) + " mm";
                    break;
                }
            if (!why.empty()) {
                record_error(session, "layer height profile of " + object->model_object()->name + " can't be used: " + why);
                return ONESLICER_ERR_VALIDATION;
            }
        }
        if (session.adaptive_layer_height)
            apply_adaptive_layer_height(print, session.adaptive_layer_height_quality);
        attach_progress_callback(print, session);""")

rep('#include "libslic3r/Slicing.hpp"\n', '#include "libslic3r/Slicing.hpp"\n#include "libslic3r/TriangleSelector.hpp"\n')

# ---- 9. capabilities ---------------------------------------------------------------------------
rep('''"faceAttributeSemantics":{"triangle":[],"brepFace":[]}''', '''"faceAttributeSemantics":{"triangle":["support","seam"],"brepFace":[]}''')
rep('''"project.faceAttributes":"unsupported"''', '''"project.faceAttributes":"partial","spoolroom.model.v1":"supported"''')

open(p, "w").write(s)
print("patched", p)
