/**
 * TypeScript interfaces for all typed document metadata shapes.
 * Mirrors the Db2 typed tables defined in ingestion-openliberty SchemaInit.java
 */

// ─── Base ─────────────────────────────────────────────────────────────────────

export interface DocumentBase {
  document_id: string;
  filename: string;
  category: string;
  chunk_count: number;
  created_at: string; // ISO 8601
  /** From DOCUMENT_FILES */
  mime_type?: string;
  file_size?: number;
  file_created_at?: string;
  title?: string;
  summary?: string;
}

// ─── Typed metadata shapes — mirror actual Db2 DOC_* table columns ────────────

export interface BuildingInspectionMetadata {
  title?: string;
  summary?: string;
  inspection_date?: string;
  country?: string;
  municipality?: string;
  address?: string;
  inspector_name?: string;
  building_type?: string;
  construction_year?: number;
  number_of_floors?: number;
  primary_materials?: string;
}

export interface DoctorVisitMetadata {
  title?: string;
  summary?: string;
  visit_date?: string;
  location?: string;
  patient_age?: number;
  patient_gender?: string;
  severity_level?: string;
}

export interface ProjectUpdateMetadata {
  title?: string;
  summary?: string;
  project_title?: string;
  company_name?: string;
  report_date?: string;
  reporting_period?: string;
  quarter?: string;
  project_manager?: string;
  percentage_complete?: number;
}

export interface SocialServicesVisitMetadata {
  title?: string;
  summary?: string;
  visit_date?: string;
  location?: string;
  address?: string;
  visit_type?: string;
  client_name?: string;
  case_severity?: string;
  next_follow_up_date?: string;
}

export interface TrafficIncidentMetadata {
  title?: string;
  summary?: string;
  incident_date?: string;
  incident_time?: string;
  location?: string;
  municipality?: string;
  incident_number?: string;
  incident_type?: string;
  reporting_officer?: string;
  number_of_vehicles?: number;
  weather_conditions?: string;
  road_conditions?: string;
}

// ─── Combined document record ─────────────────────────────────────────────────

export type TypedMetadata =
  | BuildingInspectionMetadata
  | DoctorVisitMetadata
  | ProjectUpdateMetadata
  | SocialServicesVisitMetadata
  | TrafficIncidentMetadata
  | Record<string, unknown>;

export interface Document extends DocumentBase {
  typed_metadata?: TypedMetadata;
}

// ─── Chunk record ─────────────────────────────────────────────────────────────

export interface Chunk {
  id?: string;
  chunk_id?: string;
  document_id?: string;
  chunk_index: number;
  content: string;
  content_preview?: string;
  metadata?: Record<string, unknown>;
  pages?: number[];
  headings?: string[];
  created_at: string;
}

// ─── Search result ────────────────────────────────────────────────────────────

export interface SearchResultItem {
  /** Chunk primary key (chunk_id from DOCUMENT_CHUNKS) */
  id: string;
  /** Alias emitted by some API versions */
  chunk_id?: string;
  document_id: string;
  content: string;
  score: number;
  metadata: Record<string, unknown>;
  /**
   * Human-readable title synthesised server-side from the DOC_* typed table.
   * Only populated when `category` is supplied in the search request.
   */
  title?: string;
  /**
   * Full typed metadata object from the DOC_* table.
   * Only populated when `category` is supplied in the search request.
   */
  typed_metadata?: TypedMetadata;
}

// ─── Document type config ─────────────────────────────────────────────────────

export type DocumentTypeSlug =
  | "building-inspection"
  | "doctor-visit"
  | "project-update"
  | "social-services-visit"
  | "traffic-incident"
  | "general";

/**
 * Language-independent config. All user-visible text is looked up by key in
 * the message files, never stored here:
 *  - type label:        common.documentTypes.<slug>
 *  - filter labels:     documents.filterFieldLabels.<slug>.<field key>
 *  - summary labels:    documents.summaryFieldLabels.<slug>.<field key>
 *  - suggested chat questions: documents.suggestedQuestions.<slug>
 *    and documents.suggestedQuestions.<slug>-single (single-document chat)
 */
export type DocumentTypeConfig = import("@/lib/knowledge-bases/types").KnowledgeBaseConfig;

export {
  KNOWLEDGE_BASES as DOCUMENT_TYPES,
  getKnowledgeBaseConfig as getDocumentTypeConfig,
  slugToCategory,
  categoryToSlug,
} from "@/lib/knowledge-bases/types";
