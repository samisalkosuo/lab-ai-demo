/**
 * TypeScript interfaces and configuration for Knowledge Bases.
 * A Knowledge Base represents a scoped collection of documents and chunks
 * (e.g., Building Inspections, Doctor Visits, or custom research topics).
 */

import type {
  Document,
  DocumentBase,
  Chunk,
  SearchResultItem,
  TypedMetadata,
} from "@/lib/documents/types";
import type { KnowledgeBase } from "@/lib/ingestion/client";

export type { Document, DocumentBase, Chunk, SearchResultItem, TypedMetadata };

export type KnowledgeBaseSlug =
  | "building-inspection"
  | "doctor-visit"
  | "project-update"
  | "social-services-visit"
  | "traffic-incident"
  | (string & {});

export interface KnowledgeBaseFieldConfig {
  key: string;
  type?: "text" | "select" | "date";
}

export interface KnowledgeBaseConfig {
  id: string;
  slug: KnowledgeBaseSlug;
  /**
   * The category string stored in the Db2 METADATA JSON / DOC_* tables.
   * e.g. "building_inspection" vs slug "building-inspection".
   */
  storedCategory: string;
  /** Fields to show in filter bar */
  filterFields: Array<{ key: string; type: "text" | "select" | "date" }>;
  /** Fields to show in the metadata card summary */
  summaryFields: Array<{ key: string }>;
  /** Field to use for pie-chart breakdown in stats */
  chartBreakdownField?: string;
  /** Metadata fields that get no chart card on the stats page (tiles and completeness are unaffected). */
  statsExcludeFields?: string[];
  /** Optional icon identifier for dynamic rendering */
  icon?: string;
  /** Human-readable name — used instead of i18n key for custom KBs loaded from the DB */
  name?: string;
  /** Optional description for custom KBs */
  description?: string;
  /** true for the 5 predefined seeded KBs */
  isSeeded?: boolean;
}

/**
 * Built-in seeded Knowledge Bases.
 */
export const KNOWLEDGE_BASES: KnowledgeBaseConfig[] = [
  {
    id: "building-inspection",
    slug: "building-inspection",
    storedCategory: "building_inspection",
    filterFields: [
      { key: "primary_materials", type: "text" },
      { key: "municipality", type: "text" },
      { key: "building_type", type: "text" },
      { key: "inspection_date", type: "date" },
    ],
    summaryFields: [
      { key: "inspection_date" },
      { key: "municipality" },
      { key: "building_type" },
      { key: "inspector_name" },
      { key: "address" },
      { key: "construction_year" },
      { key: "number_of_floors" },
      { key: "primary_materials" },
    ],
    chartBreakdownField: "building_type",
    statsExcludeFields: ["number_of_floors"],
    isSeeded: true,
  },
  {
    id: "doctor-visit",
    slug: "doctor-visit",
    storedCategory: "doctor_visit",
    filterFields: [
      { key: "location", type: "text" },
      { key: "severity_level", type: "text" },
      { key: "visit_date", type: "date" },
    ],
    summaryFields: [
      { key: "visit_date" },
      { key: "location" },
      { key: "patient_age" },
      { key: "patient_gender" },
      { key: "severity_level" },
    ],
    chartBreakdownField: "severity_level",
    isSeeded: true,
  },
  {
    id: "project-update",
    slug: "project-update",
    storedCategory: "project_update",
    filterFields: [
      { key: "project_title", type: "text" },
      { key: "company_name", type: "text" },
      { key: "report_date", type: "date" },
    ],
    summaryFields: [
      { key: "project_title" },
      { key: "company_name" },
      { key: "report_date" },
      { key: "reporting_period" },
      { key: "quarter" },
      { key: "project_manager" },
      { key: "percentage_complete" },
    ],
    chartBreakdownField: "quarter",
    isSeeded: true,
  },
  {
    id: "social-services-visit",
    slug: "social-services-visit",
    storedCategory: "social_services_visit",
    filterFields: [
      { key: "visit_type", type: "text" },
      { key: "case_severity", type: "text" },
      { key: "visit_date", type: "date" },
    ],
    summaryFields: [
      { key: "visit_date" },
      { key: "location" },
      { key: "address" },
      { key: "visit_type" },
      { key: "client_name" },
      { key: "case_severity" },
      { key: "next_follow_up_date" },
    ],
    chartBreakdownField: "visit_type",
    isSeeded: true,
  },
  {
    id: "traffic-incident",
    slug: "traffic-incident",
    storedCategory: "traffic_incident",
    filterFields: [
      { key: "municipality", type: "text" },
      { key: "incident_type", type: "text" },
      { key: "incident_date", type: "date" },
    ],
    summaryFields: [
      { key: "incident_date" },
      { key: "incident_time" },
      { key: "location" },
      { key: "municipality" },
      { key: "incident_number" },
      { key: "incident_type" },
      { key: "reporting_officer" },
      { key: "number_of_vehicles" },
      { key: "weather_conditions" },
      { key: "road_conditions" },
    ],
    chartBreakdownField: "incident_type",
    isSeeded: true,
  },
];

/**
 * Synthesises a KnowledgeBaseConfig from an API KnowledgeBase record.
 * Used for custom (non-seeded) KBs that are loaded from the database.
 */
export function knowledgeBaseConfigFromApi(kb: KnowledgeBase): KnowledgeBaseConfig {
  return {
    id: kb.id,
    slug: kb.slug,
    storedCategory: kb.stored_category,
    icon: kb.icon || undefined,
    name: kb.name,
    description: kb.description ?? undefined,
    isSeeded: kb.is_seeded,
    filterFields: [
      { key: "content_date", type: "date" },
      { key: "end_date", type: "date" },
      { key: "document_type", type: "text" },
      { key: "author_names", type: "text" },
      { key: "organizations", type: "text" },
      { key: "location", type: "text" },
      { key: "reference_number", type: "text" },
      { key: "keywords", type: "text" },
      { key: "persons_mentioned", type: "text" },
      { key: "language", type: "text" },
    ],
    summaryFields: [
      { key: "title" },
      { key: "summary" },
      { key: "content_date" },
      { key: "document_type" },
      { key: "author_names" },
      { key: "organizations" },
      { key: "location" },
    ],
    chartBreakdownField: "document_type",
  };
}

export function getKnowledgeBaseConfig(slugOrId: string): KnowledgeBaseConfig | undefined {
  return KNOWLEDGE_BASES.find(
    (kb) => kb.slug === slugOrId || kb.id === slugOrId || kb.storedCategory === slugOrId
  );
}

export function slugToCategory(slug: string): string {
  const kb = getKnowledgeBaseConfig(slug);
  return kb?.storedCategory ?? slug.replace(/-/g, "_");
}

export function categoryToSlug(category: string): string {
  const kb = getKnowledgeBaseConfig(category);
  return kb?.slug ?? category.replace(/_/g, "-");
}
