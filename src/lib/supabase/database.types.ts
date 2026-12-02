
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "activity_log": {
                  Row: {
                    "actor_id": string | null,"created_at": string,"data": NonNullable<Json>,"household_id": string,"id": number,"subject_id": string | null,"subject_type": string | null,"verb": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"created_at"?: string,"data"?: NonNullable<Json>,"household_id": string,"id"?: never,"subject_id"?: string | null,"subject_type"?: string | null,"verb": string
                  }
                  Update: {
                    "actor_id"?: string | null,"created_at"?: string,"data"?: NonNullable<Json>,"household_id"?: string,"id"?: never,"subject_id"?: string | null,"subject_type"?: string | null,"verb"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "activity_log_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "activity_log_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"allocation_reviews": {
                  Row: {
                    "created_at": string,"details": NonNullable<Json>,"household_id": string,"id": string,"reason": string,"resolved_at": string | null,"resolved_by": string | null,"spool_id": string,"status": string,"subject_user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"details"?: NonNullable<Json>,"household_id": string,"id"?: string,"reason": string,"resolved_at"?: string | null,"resolved_by"?: string | null,"spool_id": string,"status"?: string,"subject_user_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"details"?: NonNullable<Json>,"household_id"?: string,"id"?: string,"reason"?: string,"resolved_at"?: string | null,"resolved_by"?: string | null,"spool_id"?: string,"status"?: string,"subject_user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "allocation_reviews_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "allocation_reviews_resolved_by_fkey"
      columns: ["resolved_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "allocation_reviews_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "allocation_reviews_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    },{
      foreignKeyName: "allocation_reviews_subject_user_id_fkey"
      columns: ["subject_user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"expense_splits": {
                  Row: {
                    "expense_id": string,"household_id": string,"settled_at": string | null,"share_cents": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "expense_id": string,"household_id": string,"settled_at"?: string | null,"share_cents": number,"user_id": string
                  }
                  Update: {
                    "expense_id"?: string,"household_id"?: string,"settled_at"?: string | null,"share_cents"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "expense_splits_expense_id_fkey"
      columns: ["expense_id"]
isOneToOne: false
      referencedRelation: "expenses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expense_splits_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expense_splits_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"expenses": {
                  Row: {
                    "amount_cents": number,"created_at": string,"created_by": string,"currency": string,"description": string,"household_id": string,"id": string,"notes": string | null,"paid_by": string,"purchased_on": string,"split_mode": string,"spool_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"created_at"?: string,"created_by": string,"currency": string,"description": string,"household_id": string,"id"?: string,"notes"?: string | null,"paid_by": string,"purchased_on"?: string,"split_mode": string,"spool_id"?: string | null
                  }
                  Update: {
                    "amount_cents"?: number,"created_at"?: string,"created_by"?: string,"currency"?: string,"description"?: string,"household_id"?: string,"id"?: string,"notes"?: string | null,"paid_by"?: string,"purchased_on"?: string,"split_mode"?: string,"spool_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "expenses_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_paid_by_fkey"
      columns: ["paid_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    }
                  ]
                },"filament_ledger": {
                  Row: {
                    "amount_mg": number,"created_at": string,"created_by": string | null,"entry_type": Database["public"]['Enums']["ledger_entry_type"],"from_account": Database["public"]['Enums']["account_kind"],"from_user": string | null,"household_id": string,"id": number,"memo": string | null,"operation_id": string,"print_job_id": string | null,"reference_id": string | null,"reverses_entry_id": number | null,"spool_id": string,"to_account": Database["public"]['Enums']["account_kind"],"to_user": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_mg": number,"created_at"?: string,"created_by"?: string | null,"entry_type": Database["public"]['Enums']["ledger_entry_type"],"from_account": Database["public"]['Enums']["account_kind"],"from_user"?: string | null,"household_id": string,"id"?: never,"memo"?: string | null,"operation_id": string,"print_job_id"?: string | null,"reference_id"?: string | null,"reverses_entry_id"?: number | null,"spool_id": string,"to_account": Database["public"]['Enums']["account_kind"],"to_user"?: string | null
                  }
                  Update: {
                    "amount_mg"?: number,"created_at"?: string,"created_by"?: string | null,"entry_type"?: Database["public"]['Enums']["ledger_entry_type"],"from_account"?: Database["public"]['Enums']["account_kind"],"from_user"?: string | null,"household_id"?: string,"id"?: never,"memo"?: string | null,"operation_id"?: string,"print_job_id"?: string | null,"reference_id"?: string | null,"reverses_entry_id"?: number | null,"spool_id"?: string,"to_account"?: Database["public"]['Enums']["account_kind"],"to_user"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "filament_ledger_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_ledger_from_user_fkey"
      columns: ["from_user"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_ledger_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_ledger_job_fk"
      columns: ["print_job_id"]
isOneToOne: false
      referencedRelation: "print_jobs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_ledger_reverses_entry_id_fkey"
      columns: ["reverses_entry_id"]
isOneToOne: false
      referencedRelation: "filament_ledger"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_ledger_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_ledger_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    },{
      foreignKeyName: "filament_ledger_to_user_fkey"
      columns: ["to_user"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"filament_materials": {
                  Row: {
                    "base_type": string,"created_at": string,"density_g_cm3": number,"household_id": string | null,"id": string,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "base_type": string,"created_at"?: string,"density_g_cm3": number,"household_id"?: string | null,"id"?: string,"name": string
                  }
                  Update: {
                    "base_type"?: string,"created_at"?: string,"density_g_cm3"?: number,"household_id"?: string | null,"id"?: string,"name"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "filament_materials_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"filament_reservations": {
                  Row: {
                    "amount_mg": number,"closed_at": string | null,"created_at": string,"household_id": string,"id": string,"print_job_id": string,"spool_id": string,"status": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_mg": number,"closed_at"?: string | null,"created_at"?: string,"household_id": string,"id"?: string,"print_job_id": string,"spool_id": string,"status"?: string,"user_id": string
                  }
                  Update: {
                    "amount_mg"?: number,"closed_at"?: string | null,"created_at"?: string,"household_id"?: string,"id"?: string,"print_job_id"?: string,"spool_id"?: string,"status"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "filament_reservations_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_reservations_print_job_id_fkey"
      columns: ["print_job_id"]
isOneToOne: false
      referencedRelation: "print_jobs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_reservations_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_reservations_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    },{
      foreignKeyName: "filament_reservations_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"filament_spools": {
                  Row: {
                    "brand": string | null,"color_hex": string,"color_name": string | null,"created_at": string,"created_by": string,"density_g_cm3": number,"diameter_mm": number,"empty_spool_mg": number | null,"household_id": string,"id": string,"initial_net_mg": number,"ledger_version": number,"material_id": string | null,"material_name": string,"name": string,"notes": string | null,"purchase_date": string | null,"purchase_price_cents": number | null,"purchased_by": string | null,"remaining_mg": number,"status": Database["public"]['Enums']["spool_status"],"storage_location": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "brand"?: string | null,"color_hex"?: string,"color_name"?: string | null,"created_at"?: string,"created_by": string,"density_g_cm3": number,"diameter_mm"?: number,"empty_spool_mg"?: number | null,"household_id": string,"id"?: string,"initial_net_mg": number,"ledger_version"?: number,"material_id"?: string | null,"material_name": string,"name": string,"notes"?: string | null,"purchase_date"?: string | null,"purchase_price_cents"?: number | null,"purchased_by"?: string | null,"remaining_mg"?: number,"status"?: Database["public"]['Enums']["spool_status"],"storage_location"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "brand"?: string | null,"color_hex"?: string,"color_name"?: string | null,"created_at"?: string,"created_by"?: string,"density_g_cm3"?: number,"diameter_mm"?: number,"empty_spool_mg"?: number | null,"household_id"?: string,"id"?: string,"initial_net_mg"?: number,"ledger_version"?: number,"material_id"?: string | null,"material_name"?: string,"name"?: string,"notes"?: string | null,"purchase_date"?: string | null,"purchase_price_cents"?: number | null,"purchased_by"?: string | null,"remaining_mg"?: number,"status"?: Database["public"]['Enums']["spool_status"],"storage_location"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "filament_spools_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_spools_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_spools_material_id_fkey"
      columns: ["material_id"]
isOneToOne: false
      referencedRelation: "filament_materials"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "filament_spools_purchased_by_fkey"
      columns: ["purchased_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"household_allocation_defaults": {
                  Row: {
                    "allocation_mode": Database["public"]['Enums']["allocation_mode"],"excluded_user_ids": (string)[],"household_id": string,"percentages": NonNullable<Json>,"redistribution_policy": string,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "allocation_mode"?: Database["public"]['Enums']["allocation_mode"],"excluded_user_ids"?: (string)[],"household_id": string,"percentages"?: NonNullable<Json>,"redistribution_policy"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "allocation_mode"?: Database["public"]['Enums']["allocation_mode"],"excluded_user_ids"?: (string)[],"household_id"?: string,"percentages"?: NonNullable<Json>,"redistribution_policy"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "household_allocation_defaults_household_id_fkey"
      columns: ["household_id"]
isOneToOne: true
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "household_allocation_defaults_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"household_invitations": {
                  Row: {
                    "created_at": string,"created_by": string,"excluded_spool_ids": (string)[],"expires_at": string,"household_id": string,"id": string,"max_uses": number,"revoked_at": string | null,"role": Database["public"]['Enums']["member_role"],"token_hash": string,"use_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"excluded_spool_ids"?: (string)[],"expires_at"?: string,"household_id": string,"id"?: string,"max_uses"?: number,"revoked_at"?: string | null,"role"?: Database["public"]['Enums']["member_role"],"token_hash": string,"use_count"?: number
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"excluded_spool_ids"?: (string)[],"expires_at"?: string,"household_id"?: string,"id"?: string,"max_uses"?: number,"revoked_at"?: string | null,"role"?: Database["public"]['Enums']["member_role"],"token_hash"?: string,"use_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "household_invitations_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "household_invitations_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"household_members": {
                  Row: {
                    "household_id": string,"joined_at": string,"left_at": string | null,"removed_by": string | null,"role": Database["public"]['Enums']["member_role"],"status": Database["public"]['Enums']["member_status"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "household_id": string,"joined_at"?: string,"left_at"?: string | null,"removed_by"?: string | null,"role"?: Database["public"]['Enums']["member_role"],"status"?: Database["public"]['Enums']["member_status"],"user_id": string
                  }
                  Update: {
                    "household_id"?: string,"joined_at"?: string,"left_at"?: string | null,"removed_by"?: string | null,"role"?: Database["public"]['Enums']["member_role"],"status"?: Database["public"]['Enums']["member_status"],"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "household_members_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "household_members_removed_by_fkey"
      columns: ["removed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "household_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"households": {
                  Row: {
                    "created_at": string,"currency": string,"id": string,"name": string,"owner_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"currency"?: string,"id"?: string,"name": string,"owner_id": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"currency"?: string,"id"?: string,"name"?: string,"owner_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "households_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"print_analysis": {
                  Row: {
                    "adhesion": string | null,"analysis_origin": string,"artifact_id": string | null,"bed_temp_c": number | null,"confidence": string,"created_at": string,"dimensions_mm": Json | null,"estimated_duration_s": number | null,"extrusion_length_mm": number | null,"filament_length_mm": number | null,"filament_volume_mm3": number | null,"household_id": string,"id": string,"infill_pattern": string | null,"infill_percent": number | null,"layer_count": number | null,"layer_height_mm": number | null,"length_source": string | null,"material": string | null,"metadata": NonNullable<Json>,"method": string,"nozzle_diameter_mm": number | null,"nozzle_temp_c": number | null,"parser_version": string,"printer_profile": string | null,"reported_density_g_cm3": number | null,"reported_diameter_mm": number | null,"reported_mass_mg": number | null,"requires_review": boolean,"slicer_name": string | null,"slicer_version": string | null,"supports": string | null,"tool_count": number,"warnings": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "adhesion"?: string | null,"analysis_origin"?: string,"artifact_id"?: string | null,"bed_temp_c"?: number | null,"confidence": string,"created_at"?: string,"dimensions_mm"?: Json | null,"estimated_duration_s"?: number | null,"extrusion_length_mm"?: number | null,"filament_length_mm"?: number | null,"filament_volume_mm3"?: number | null,"household_id": string,"id"?: string,"infill_pattern"?: string | null,"infill_percent"?: number | null,"layer_count"?: number | null,"layer_height_mm"?: number | null,"length_source"?: string | null,"material"?: string | null,"metadata"?: NonNullable<Json>,"method": string,"nozzle_diameter_mm"?: number | null,"nozzle_temp_c"?: number | null,"parser_version": string,"printer_profile"?: string | null,"reported_density_g_cm3"?: number | null,"reported_diameter_mm"?: number | null,"reported_mass_mg"?: number | null,"requires_review"?: boolean,"slicer_name"?: string | null,"slicer_version"?: string | null,"supports"?: string | null,"tool_count"?: number,"warnings"?: NonNullable<Json>
                  }
                  Update: {
                    "adhesion"?: string | null,"analysis_origin"?: string,"artifact_id"?: string | null,"bed_temp_c"?: number | null,"confidence"?: string,"created_at"?: string,"dimensions_mm"?: Json | null,"estimated_duration_s"?: number | null,"extrusion_length_mm"?: number | null,"filament_length_mm"?: number | null,"filament_volume_mm3"?: number | null,"household_id"?: string,"id"?: string,"infill_pattern"?: string | null,"infill_percent"?: number | null,"layer_count"?: number | null,"layer_height_mm"?: number | null,"length_source"?: string | null,"material"?: string | null,"metadata"?: NonNullable<Json>,"method"?: string,"nozzle_diameter_mm"?: number | null,"nozzle_temp_c"?: number | null,"parser_version"?: string,"printer_profile"?: string | null,"reported_density_g_cm3"?: number | null,"reported_diameter_mm"?: number | null,"reported_mass_mg"?: number | null,"requires_review"?: boolean,"slicer_name"?: string | null,"slicer_version"?: string | null,"supports"?: string | null,"tool_count"?: number,"warnings"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "print_analysis_artifact_id_fkey"
      columns: ["artifact_id"]
isOneToOne: false
      referencedRelation: "print_artifacts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "print_analysis_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"print_artifacts": {
                  Row: {
                    "content_sha256": string | null,"created_at": string,"created_by": string,"derived_from_artifact_id": string | null,"file_format": string,"file_size_bytes": number | null,"household_id": string,"id": string,"original_filename": string,"slice_config": Json | null,"slice_config_hash": string | null,"thumbnail_base64": string | null,"thumbnail_mime": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "content_sha256"?: string | null,"created_at"?: string,"created_by": string,"derived_from_artifact_id"?: string | null,"file_format"?: string,"file_size_bytes"?: number | null,"household_id": string,"id"?: string,"original_filename": string,"slice_config"?: Json | null,"slice_config_hash"?: string | null,"thumbnail_base64"?: string | null,"thumbnail_mime"?: string | null
                  }
                  Update: {
                    "content_sha256"?: string | null,"created_at"?: string,"created_by"?: string,"derived_from_artifact_id"?: string | null,"file_format"?: string,"file_size_bytes"?: number | null,"household_id"?: string,"id"?: string,"original_filename"?: string,"slice_config"?: Json | null,"slice_config_hash"?: string | null,"thumbnail_base64"?: string | null,"thumbnail_mime"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "print_artifacts_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "print_artifacts_derived_from_artifact_id_fkey"
      columns: ["derived_from_artifact_id"]
isOneToOne: false
      referencedRelation: "print_artifacts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "print_artifacts_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"print_jobs": {
                  Row: {
                    "analysis_id": string | null,"artifact_id": string | null,"created_at": string,"created_by": string,"description": string | null,"estimate_confidence": string,"estimate_flags": NonNullable<Json>,"estimate_method": string,"estimate_mg": number,"estimate_origin": string,"estimated_duration_s": number | null,"failure_percent": number | null,"failure_reason": string | null,"finished_at": string | null,"household_id": string,"id": string,"name": string,"notes": string | null,"owner_id": string,"printer_id": string | null,"queued_at": string | null,"repeat_of": string | null,"retrospective": boolean,"settled_mg": number | null,"settlement_method": string | null,"source_platform": string | null,"source_url": string | null,"spool_id": string,"started_at": string | null,"status": Database["public"]['Enums']["print_status"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id"?: string | null,"artifact_id"?: string | null,"created_at"?: string,"created_by": string,"description"?: string | null,"estimate_confidence"?: string,"estimate_flags"?: NonNullable<Json>,"estimate_method": string,"estimate_mg": number,"estimate_origin"?: string,"estimated_duration_s"?: number | null,"failure_percent"?: number | null,"failure_reason"?: string | null,"finished_at"?: string | null,"household_id": string,"id"?: string,"name": string,"notes"?: string | null,"owner_id": string,"printer_id"?: string | null,"queued_at"?: string | null,"repeat_of"?: string | null,"retrospective"?: boolean,"settled_mg"?: number | null,"settlement_method"?: string | null,"source_platform"?: string | null,"source_url"?: string | null,"spool_id": string,"started_at"?: string | null,"status"?: Database["public"]['Enums']["print_status"],"updated_at"?: string
                  }
                  Update: {
                    "analysis_id"?: string | null,"artifact_id"?: string | null,"created_at"?: string,"created_by"?: string,"description"?: string | null,"estimate_confidence"?: string,"estimate_flags"?: NonNullable<Json>,"estimate_method"?: string,"estimate_mg"?: number,"estimate_origin"?: string,"estimated_duration_s"?: number | null,"failure_percent"?: number | null,"failure_reason"?: string | null,"finished_at"?: string | null,"household_id"?: string,"id"?: string,"name"?: string,"notes"?: string | null,"owner_id"?: string,"printer_id"?: string | null,"queued_at"?: string | null,"repeat_of"?: string | null,"retrospective"?: boolean,"settled_mg"?: number | null,"settlement_method"?: string | null,"source_platform"?: string | null,"source_url"?: string | null,"spool_id"?: string,"started_at"?: string | null,"status"?: Database["public"]['Enums']["print_status"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "print_jobs_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "print_analysis"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "print_jobs_artifact_id_fkey"
      columns: ["artifact_id"]
isOneToOne: false
      referencedRelation: "print_artifacts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "print_jobs_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "print_jobs_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "print_jobs_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "print_jobs_printer_id_fkey"
      columns: ["printer_id"]
isOneToOne: false
      referencedRelation: "printers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "print_jobs_repeat_of_fkey"
      columns: ["repeat_of"]
isOneToOne: false
      referencedRelation: "print_jobs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "print_jobs_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "print_jobs_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    }
                  ]
                },"printers": {
                  Row: {
                    "archived_at": string | null,"bed_origin": string,"build_volume_mm": (number)[] | null,"created_at": string,"household_id": string,"id": string,"loaded_spool_id": string | null,"manual_status": Database["public"]['Enums']["printer_manual_status"],"model": string | null,"name": string,"nozzle_diameter_mm": number | null,"provider": string,"status_note": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"bed_origin"?: string,"build_volume_mm"?: (number)[] | null,"created_at"?: string,"household_id": string,"id"?: string,"loaded_spool_id"?: string | null,"manual_status"?: Database["public"]['Enums']["printer_manual_status"],"model"?: string | null,"name": string,"nozzle_diameter_mm"?: number | null,"provider"?: string,"status_note"?: string | null
                  }
                  Update: {
                    "archived_at"?: string | null,"bed_origin"?: string,"build_volume_mm"?: (number)[] | null,"created_at"?: string,"household_id"?: string,"id"?: string,"loaded_spool_id"?: string | null,"manual_status"?: Database["public"]['Enums']["printer_manual_status"],"model"?: string | null,"name"?: string,"nozzle_diameter_mm"?: number | null,"provider"?: string,"status_note"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "printers_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "printers_loaded_spool_fk"
      columns: ["loaded_spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "printers_loaded_spool_fk"
      columns: ["loaded_spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "accent_hex": string,"avatar_path": string | null,"created_at": string,"display_name": string,"id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accent_hex"?: string,"avatar_path"?: string | null,"created_at"?: string,"display_name": string,"id": string,"updated_at"?: string
                  }
                  Update: {
                    "accent_hex"?: string,"avatar_path"?: string | null,"created_at"?: string,"display_name"?: string,"id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"quota_requests": {
                  Row: {
                    "amount_mg": number,"created_at": string,"household_id": string,"id": string,"kind": string,"message": string | null,"print_job_id": string | null,"recipient_id": string | null,"requester_id": string,"resolved_at": string | null,"resolved_by": string | null,"spool_id": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_mg": number,"created_at"?: string,"household_id": string,"id"?: string,"kind": string,"message"?: string | null,"print_job_id"?: string | null,"recipient_id"?: string | null,"requester_id": string,"resolved_at"?: string | null,"resolved_by"?: string | null,"spool_id": string,"status"?: string
                  }
                  Update: {
                    "amount_mg"?: number,"created_at"?: string,"household_id"?: string,"id"?: string,"kind"?: string,"message"?: string | null,"print_job_id"?: string | null,"recipient_id"?: string | null,"requester_id"?: string,"resolved_at"?: string | null,"resolved_by"?: string | null,"spool_id"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "quota_requests_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "quota_requests_print_job_id_fkey"
      columns: ["print_job_id"]
isOneToOne: false
      referencedRelation: "print_jobs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "quota_requests_recipient_id_fkey"
      columns: ["recipient_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "quota_requests_requester_id_fkey"
      columns: ["requester_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "quota_requests_resolved_by_fkey"
      columns: ["resolved_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "quota_requests_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "quota_requests_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    }
                  ]
                },"quota_transfers": {
                  Row: {
                    "amount_mg": number,"created_at": string,"from_user": string,"household_id": string,"id": string,"note": string | null,"operation_id": string,"spool_id": string,"to_user": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_mg": number,"created_at"?: string,"from_user": string,"household_id": string,"id"?: string,"note"?: string | null,"operation_id": string,"spool_id": string,"to_user": string
                  }
                  Update: {
                    "amount_mg"?: number,"created_at"?: string,"from_user"?: string,"household_id"?: string,"id"?: string,"note"?: string | null,"operation_id"?: string,"spool_id"?: string,"to_user"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "quota_transfers_from_user_fkey"
      columns: ["from_user"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "quota_transfers_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "quota_transfers_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "quota_transfers_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    },{
      foreignKeyName: "quota_transfers_to_user_fkey"
      columns: ["to_user"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"reconciliation_records": {
                  Row: {
                    "created_at": string,"created_by": string,"discrepancy_mg": number,"empty_spool_mg": number | null,"household_id": string,"id": string,"measured_gross_mg": number | null,"measured_net_mg": number,"member_id": string | null,"note": string | null,"operation_id": string,"recorded_mg": number,"spool_id": string,"strategy": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"discrepancy_mg": number,"empty_spool_mg"?: number | null,"household_id": string,"id"?: string,"measured_gross_mg"?: number | null,"measured_net_mg": number,"member_id"?: string | null,"note"?: string | null,"operation_id": string,"recorded_mg": number,"spool_id": string,"strategy": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"discrepancy_mg"?: number,"empty_spool_mg"?: number | null,"household_id"?: string,"id"?: string,"measured_gross_mg"?: number | null,"measured_net_mg"?: number,"member_id"?: string | null,"note"?: string | null,"operation_id"?: string,"recorded_mg"?: number,"spool_id"?: string,"strategy"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reconciliation_records_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reconciliation_records_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reconciliation_records_member_id_fkey"
      columns: ["member_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reconciliation_records_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reconciliation_records_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    }
                  ]
                },"spool_allocation_policies": {
                  Row: {
                    "holdback_mg": number,"mode": Database["public"]['Enums']["allocation_mode"],"redistribution_policy": string,"spool_id": string,"updated_at": string,"updated_by": string | null,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "holdback_mg"?: number,"mode"?: Database["public"]['Enums']["allocation_mode"],"redistribution_policy"?: string,"spool_id": string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number
                  }
                  Update: {
                    "holdback_mg"?: number,"mode"?: Database["public"]['Enums']["allocation_mode"],"redistribution_policy"?: string,"spool_id"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "spool_allocation_policies_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: true
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "spool_allocation_policies_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: true
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    },{
      foreignKeyName: "spool_allocation_policies_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"spool_allocation_targets": {
                  Row: {
                    "basis_points": number | null,"spool_id": string,"target_mg": number | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "basis_points"?: number | null,"spool_id": string,"target_mg"?: number | null,"user_id": string
                  }
                  Update: {
                    "basis_points"?: number | null,"spool_id"?: string,"target_mg"?: number | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "spool_allocation_targets_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "spool_allocation_targets_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    },{
      foreignKeyName: "spool_allocation_targets_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"spool_balances": {
                  Row: {
                    "account": Database["public"]['Enums']["account_kind"],"balance_mg": number,"member_key": string,"spool_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account": Database["public"]['Enums']["account_kind"],"balance_mg"?: number,"member_key"?: string,"spool_id": string
                  }
                  Update: {
                    "account"?: Database["public"]['Enums']["account_kind"],"balance_mg"?: number,"member_key"?: string,"spool_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "spool_balances_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "spool_balances_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    }
                  ]
                },"spool_member_exclusions": {
                  Row: {
                    "created_at": string,"created_by": string | null,"spool_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"spool_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"spool_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "spool_member_exclusions_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "spool_member_exclusions_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "spool_member_exclusions_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    },{
      foreignKeyName: "spool_member_exclusions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"spool_transfer_credits": {
                  Row: {
                    "giver_id": string,"outstanding_mg": number,"receiver_id": string,"spool_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "giver_id": string,"outstanding_mg": number,"receiver_id": string,"spool_id": string,"updated_at"?: string
                  }
                  Update: {
                    "giver_id"?: string,"outstanding_mg"?: number,"receiver_id"?: string,"spool_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "spool_transfer_credits_giver_id_fkey"
      columns: ["giver_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "spool_transfer_credits_receiver_id_fkey"
      columns: ["receiver_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "spool_transfer_credits_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "filament_spools"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "spool_transfer_credits_spool_id_fkey"
      columns: ["spool_id"]
isOneToOne: false
      referencedRelation: "member_spool_quotas"
      referencedColumns: ["spool_id"]
    }
                  ]
                }
          }
          Views: {
            "member_spool_quotas": {
                  Row: {
                    "available_mg": number | null,"consumed_mg": number | null,"eligible": boolean | null,"household_id": string,"loss_mg": number | null,"reserved_mg": number | null,"spool_id": string,"user_id": string,"waste_mg": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "filament_spools_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "household_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "accept_invitation":
{ Args: { "p_idempotency_key"?: string,"p_token": string }; Returns: Json
                           },
"apply_allocation":
{ Args: { "p_expected_version": number,"p_holdback_mg": number,"p_idempotency_key"?: string,"p_mode": Database["public"]['Enums']["allocation_mode"],"p_policy"?: string,"p_spool": string,"p_targets": Json }; Returns: Json
                           },
"cancel_print_job":
{ Args: { "p_consumed_weight_g"?: number,"p_idempotency_key"?: string,"p_job": string,"p_reason"?: string }; Returns: Json
                           },
"complete_print_job":
{ Args: { "p_actual_weight_g"?: number,"p_idempotency_key"?: string,"p_job": string,"p_overage_strategy"?: string,"p_settlement_method"?: string }; Returns: Json
                           },
"create_expense":
{ Args: { "p_expense": Json,"p_household": string }; Returns: string
                           },
"create_household":
{ Args: { "p_name": string,"p_printer_model"?: string,"p_printer_name"?: string }; Returns: string
                           },
"create_invitation":
{ Args: { "p_excluded_spool_ids"?: (string)[],"p_expires_in_hours"?: number,"p_household": string,"p_max_uses"?: number,"p_role"?: Database["public"]['Enums']["member_role"] }; Returns: Json
                           },
"create_print_job":
{ Args: { "p_household": string,"p_idempotency_key"?: string,"p_job": Json }; Returns: Json
                           },
"create_printer":
{ Args: { "p_household": string,"p_model"?: string,"p_name": string }; Returns: string
                           },
"create_quota_request":
{ Args: { "p_amount_mg": number,"p_kind": string,"p_message"?: string,"p_print_job"?: string,"p_recipient"?: string,"p_spool": string }; Returns: string
                           },
"create_spool":
{ Args: { "p_household": string,"p_idempotency_key"?: string,"p_spool": Json }; Returns: Json
                           },
"delete_expense":
{ Args: { "p_expense": string }; Returns: undefined
                           },
"dismiss_allocation_review":
{ Args: { "p_review": string }; Returns: undefined
                           },
"duplicate_spool":
{ Args: { "p_idempotency_key"?: string,"p_spool": string }; Returns: Json
                           },
"fail_print_job":
{ Args: { "p_consumed_weight_g"?: number,"p_idempotency_key"?: string,"p_job": string,"p_mode": string,"p_overage_strategy"?: string,"p_percent"?: number,"p_reason"?: string }; Returns: Json
                           },
"get_invitation":
{ Args: { "p_token": string }; Returns: Json
                           },
"leave_household":
{ Args: { "p_household": string,"p_idempotency_key"?: string }; Returns: Json
                           },
"load_spool":
{ Args: { "p_printer": string,"p_spool": string }; Returns: undefined
                           },
"preview_allocation":
{ Args: { "p_holdback_mg"?: number,"p_mode": Database["public"]['Enums']["allocation_mode"],"p_policy"?: string,"p_spool": string,"p_targets"?: Json }; Returns: Json
                           },
"queue_print_job":
{ Args: { "p_idempotency_key"?: string,"p_job": string }; Returns: Json
                           },
"reassign_print_job":
{ Args: { "p_idempotency_key"?: string,"p_job": string,"p_new_owner": string }; Returns: Json
                           },
"reconcile_spool":
{ Args: { "p_expected_version"?: number,"p_idempotency_key"?: string,"p_measured_gross_g": number,"p_measured_net_g": number,"p_member"?: string,"p_note"?: string,"p_spool": string,"p_strategy": string }; Returns: Json
                           },
"remove_member":
{ Args: { "p_household": string,"p_idempotency_key"?: string,"p_user": string }; Returns: Json
                           },
"repeat_print_job":
{ Args: { "p_idempotency_key"?: string,"p_job": string,"p_spool"?: string,"p_status"?: string }; Returns: Json
                           },
"resolve_quota_request":
{ Args: { "p_approve": boolean,"p_idempotency_key"?: string,"p_request": string }; Returns: Json
                           },
"revoke_invitation":
{ Args: { "p_invitation": string }; Returns: undefined
                           },
"set_expense_settled":
{ Args: { "p_expense": string,"p_settled": boolean,"p_user": string }; Returns: undefined
                           },
"set_household_allocation_defaults":
{ Args: { "p_excluded_user_ids": (string)[],"p_household": string,"p_mode": Database["public"]['Enums']["allocation_mode"],"p_percentages": Json,"p_policy": string }; Returns: undefined
                           },
"set_member_role":
{ Args: { "p_household": string,"p_role": Database["public"]['Enums']["member_role"],"p_user": string }; Returns: undefined
                           },
"set_redistribution_policy":
{ Args: { "p_policy": string,"p_spool": string }; Returns: undefined
                           },
"set_spool_eligibility":
{ Args: { "p_eligible": boolean,"p_idempotency_key"?: string,"p_spool": string,"p_user": string }; Returns: Json
                           },
"start_print_job":
{ Args: { "p_idempotency_key"?: string,"p_job": string,"p_printer"?: string }; Returns: Json
                           },
"submit_print":
{ Args: { "p_household": string,"p_idempotency_key"?: string,"p_submission": Json }; Returns: Json
                           },
"transfer_ownership":
{ Args: { "p_household": string,"p_new_owner": string }; Returns: undefined
                           },
"transfer_quota":
{ Args: { "p_amount_mg": number,"p_idempotency_key"?: string,"p_note"?: string,"p_spool": string,"p_to": string }; Returns: Json
                           },
"unqueue_print_job":
{ Args: { "p_idempotency_key"?: string,"p_job": string }; Returns: Json
                           },
"update_printer_profile":
{ Args: { "p_bed_x": number,"p_bed_y": number,"p_max_z": number,"p_model": string,"p_name": string,"p_nozzle_mm": number,"p_origin": string,"p_printer": string }; Returns: undefined
                           },
"verify_spool_ledger":
{ Args: { "p_spool": string }; Returns: Json
                           }
          }
          Enums: {
            "account_kind": "supply"|"unallocated"|"available"|"reserved"|"consumed"|"waste"|"loss","allocation_mode": "equal"|"custom"|"percentage","file_kind": "gcode"|"stl"|"3mf"|"obj","ledger_entry_type": "initial_inventory"|"initial_allocation"|"allocation_change"|"redistribution"|"eligibility_change"|"member_departure"|"reservation"|"reservation_release"|"consumption"|"failed_waste"|"cancel_waste"|"overage_settlement"|"quota_transfer"|"inventory_adjustment"|"reconciliation"|"reversal","member_role": "admin"|"member","member_status": "active"|"left"|"removed","print_status": "draft"|"queued"|"printing"|"completed"|"failed"|"cancelled","printer_manual_status": "idle"|"maintenance"|"offline","spool_status": "new"|"partially_used"|"active"|"stored"|"empty"|"archived"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "account_kind": ["supply", "unallocated", "available", "reserved", "consumed", "waste", "loss"],"allocation_mode": ["equal", "custom", "percentage"],"file_kind": ["gcode", "stl", "3mf", "obj"],"ledger_entry_type": ["initial_inventory", "initial_allocation", "allocation_change", "redistribution", "eligibility_change", "member_departure", "reservation", "reservation_release", "consumption", "failed_waste", "cancel_waste", "overage_settlement", "quota_transfer", "inventory_adjustment", "reconciliation", "reversal"],"member_role": ["admin", "member"],"member_status": ["active", "left", "removed"],"print_status": ["draft", "queued", "printing", "completed", "failed", "cancelled"],"printer_manual_status": ["idle", "maintenance", "offline"],"spool_status": ["new", "partially_used", "active", "stored", "empty", "archived"]
          }
        }
} as const
