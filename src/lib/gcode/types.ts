export const PARSER_VERSION = "spoolroom-gcode/1.0.0";

export type AnalysisMethod = "metadata_mass" | "metadata_length" | "metadata_volume" | "extrusion" | "none";
export type Confidence = "high" | "medium" | "low" | "none";

export type WarningCode =
  | "binary_file"
  | "not_gcode"
  | "malformed_lines"
  | "long_lines"
  | "multi_tool"
  | "filament_change"
  | "wipe_tower"
  | "volumetric_extrusion"
  | "firmware_retraction_unbalanced"
  | "firmware_retraction"
  | "flow_override"
  | "ambiguous_g90_after_m83"
  | "negative_net_extrusion"
  | "metadata_extrusion_mismatch"
  | "metadata_mass_density_mismatch"
  | "no_extrusion"
  | "truncated";

export interface AnalysisWarning {
  code: WarningCode;
  severity: "info" | "warning" | "error";
  message: string;
}

export type SlicerId =
  | "cura"
  | "prusaslicer"
  | "superslicer"
  | "orcaslicer"
  | "bambustudio"
  | "simplify3d"
  | "ideamaker"
  | "unknown";

/** Values read from slicer comments. Only fields that were actually present are set. */
export interface SlicerMetadata {
  slicer: SlicerId;
  slicerName?: string;
  slicerVersion?: string;
  flavor?: string;
  filamentLengthMm?: number;
  filamentVolumeMm3?: number;
  filamentMassG?: number;
  /** Per-extruder values when the slicer lists more than one. */
  perToolLengthMm?: number[];
  perToolMassG?: number[];
  filamentDiameterMm?: number;
  filamentDensity?: number;
  material?: string;
  durationS?: number;
  layerHeightMm?: number;
  layerCount?: number;
  nozzleTempC?: number;
  bedTempC?: number;
  nozzleDiameterMm?: number;
  infillPercent?: number;
  supports?: string;
  dimensionsMm?: { x: number; y: number; z: number };
  relativeE?: boolean;
  volumetricE?: boolean;
  wipeTower?: boolean;
}

export interface ExtrusionStats {
  /** Net filament length pushed through linear-E moves (mm). */
  netLengthMm: number;
  /** Net volume pushed through volumetric-E moves (mm³). */
  netVolumeMm3: number;
  /** Diameter declared by M200 D for volumetric conversion, if any. */
  volumetricDiameterMm?: number;
  retractions: number;
  extrudingMoves: number;
  toolsUsed: number[];
  toolChanges: number;
  filamentChanges: number;
  firmwareRetracts: number;
  firmwareUnretracts: number;
  arcMoves: number;
  g92Resets: number;
  layerMarkers: number;
  maxZ?: number;
  bounds?: { minX: number; maxX: number; minY: number; maxY: number };
  firstNozzleTempC?: number;
  firstBedTempC?: number;
  flowOverride: boolean;
  ambiguousG90: boolean;
}

export interface Thumbnail {
  width: number;
  height: number;
  format: "png" | "jpg" | "qoi";
  base64: string;
}

export interface GcodeAnalysis {
  parserVersion: string;
  method: AnalysisMethod;
  confidence: Confidence;
  slicer: SlicerId;
  slicerName?: string;
  slicerVersion?: string;
  /** Best available filament length (mm), from metadata or extrusion. */
  filamentLengthMm?: number;
  lengthSource?: "metadata" | "extrusion";
  filamentVolumeMm3?: number;
  extrusionLengthMm?: number;
  reportedMassG?: number;
  reportedDiameterMm?: number;
  reportedDensity?: number;
  durationS?: number;
  material?: string;
  layerHeightMm?: number;
  layerCount?: number;
  nozzleTempC?: number;
  bedTempC?: number;
  nozzleDiameterMm?: number;
  infillPercent?: number;
  supports?: string;
  dimensionsMm?: { x: number; y: number; z: number; source: "metadata" | "toolpath" };
  toolCount: number;
  requiresReview: boolean;
  warnings: AnalysisWarning[];
  thumbnail?: Thumbnail;
  stats: {
    lines: number;
    bytes: number;
    commentLines: number;
    malformedLines: number;
    extrusion: ExtrusionStats;
  };
}
