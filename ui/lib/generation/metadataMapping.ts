/**
 * Pure mapping from generation parameters to typed metadata (no LLM, no I/O).
 * Field names match the ingestion service's `*Metadata` records
 * (ingestion-openliberty/.../model/*Metadata.java).
 */

import {
  REPORT_TYPE_BUILDING_INSPECTION,
  REPORT_TYPE_DOCTOR_VISIT,
  REPORT_TYPE_PROJECT_UPDATE,
  REPORT_TYPE_SOCIAL_SERVICES_VISIT,
  REPORT_TYPE_TRAFFIC_INCIDENT,
  type BuildingInspectionParams,
  type DoctorVisitParams,
  type ProjectUpdateParams,
  type ReportRequest,
  type ReportType,
  type SocialServicesVisitParams,
  type TrafficIncidentParams,
} from "./reportTypes";

export type MetadataValue = string | number | null;

/**
 * Metadata JSON for `/documents/ingest/<type>`. Every field of the matching Java record is
 * present as a key; unknown values are null.
 */
export type ReportMetadata = Record<string, MetadataValue>;

export type FieldKind = "string" | "integer" | "date" | "time";

export interface FieldSpec {
  name: string;
  kind: FieldKind;
  /** Hint for the extraction prompt (only used for fields the LLM has to fill). */
  hint: string;
}

const str = (name: string, hint: string): FieldSpec => ({ name, kind: "string", hint });
const int = (name: string, hint: string): FieldSpec => ({ name, kind: "integer", hint });
const isoDate = (name: string, hint: string): FieldSpec => ({ name, kind: "date", hint });
const time = (name: string, hint: string): FieldSpec => ({ name, kind: "time", hint });

/**
 * Fields that can be filled by the LLM, per report type. Fields that are always known
 * (document, document_type, title) are not listed. `summary` is handled separately.
 */
export const FILLABLE_FIELDS: Record<ReportType, readonly FieldSpec[]> = {
  [REPORT_TYPE_DOCTOR_VISIT]: [
    str("location", "clinic or hospital location (municipality)"),
    int("patient_age", "patient age in years"),
    str("patient_gender", '"male" or "female"'),
    str("severity_level", "severity level 1-5 as a string"),
    isoDate("visit_date", "visit date, YYYY-MM-DD"),
  ],
  [REPORT_TYPE_TRAFFIC_INCIDENT]: [
    isoDate("incident_date", "incident date, YYYY-MM-DD"),
    time("incident_time", "incident time, HH:MM (24 hour)"),
    str("location", "where the incident happened (street, intersection, road)"),
    str("municipality", "municipality"),
    str("incident_number", "incident or case reference number written in the report"),
    str("incident_type", 'short type such as "collision", "single-vehicle accident" or "hit and run"'),
    str("reporting_officer", "name of the reporting officer"),
    int("number_of_vehicles", "number of vehicles involved"),
    str("weather_conditions", "weather conditions"),
    str("road_conditions", "road conditions"),
  ],
  [REPORT_TYPE_BUILDING_INSPECTION]: [
    isoDate("inspection_date", "inspection date, YYYY-MM-DD"),
    str("country", "country"),
    str("municipality", "municipality"),
    str("address", "street address of the building"),
    str("inspector_name", "name of the inspector"),
    str("building_type", "building type"),
    int("construction_year", "year the building was constructed"),
    int("number_of_floors", "number of floors"),
    str("primary_materials", "primary construction materials"),
  ],
  [REPORT_TYPE_PROJECT_UPDATE]: [
    str("project_title", "project title"),
    str("company_name", "company name written in the report"),
    isoDate("report_date", "report date, YYYY-MM-DD"),
    str("reporting_period", "reporting period covered by the report"),
    str("quarter", 'quarter, for example "Q2 2025"'),
    str("project_manager", "name of the project manager"),
    int("percentage_complete", "overall project completion, integer 0-100"),
  ],
  [REPORT_TYPE_SOCIAL_SERVICES_VISIT]: [
    isoDate("visit_date", "visit date, YYYY-MM-DD"),
    str("location", "visit location"),
    str("address", "street address of the visit"),
    str("visit_type", "type of visit"),
    str("client_name", "name of the client or family"),
    str("case_severity", "case severity"),
    isoDate("next_follow_up_date", "date of the next follow-up visit, YYYY-MM-DD"),
  ],
};

/** Every JSON property of each Java record, in record order. */
export const METADATA_FIELD_NAMES: Record<ReportType, readonly string[]> = {
  [REPORT_TYPE_DOCTOR_VISIT]: [
    "document", "document_type", "visit_date", "location", "patient_age",
    "patient_gender", "severity_level", "title", "summary",
  ],
  [REPORT_TYPE_TRAFFIC_INCIDENT]: [
    "document", "document_type", "incident_date", "incident_time", "location",
    "municipality", "incident_number", "incident_type", "reporting_officer",
    "number_of_vehicles", "weather_conditions", "road_conditions", "title", "summary",
  ],
  [REPORT_TYPE_BUILDING_INSPECTION]: [
    "document", "document_type", "inspection_date", "country", "municipality", "address",
    "inspector_name", "building_type", "construction_year", "number_of_floors",
    "primary_materials", "title", "summary",
  ],
  [REPORT_TYPE_PROJECT_UPDATE]: [
    "document", "document_type", "project_title", "company_name", "report_date",
    "reporting_period", "quarter", "project_manager", "percentage_complete", "title", "summary",
  ],
  [REPORT_TYPE_SOCIAL_SERVICES_VISIT]: [
    "document", "document_type", "visit_date", "location", "address", "visit_type",
    "client_name", "case_severity", "next_follow_up_date", "title", "summary",
  ],
};

// --- Date helpers (string based, no time zone surprises) ----------------------

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Local calendar date of `now` as YYYY-MM-DD. */
function isoToday(now: Date): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function isValidIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return (
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() === Number(m[2]) - 1 &&
    d.getUTCDate() === Number(m[3])
  );
}

/** DD.MM.YYYY -> YYYY-MM-DD. Returns null when the input is not a valid DD.MM.YYYY date. */
export function toIsoDate(ddmmyyyy: string): string | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(ddmmyyyy.trim());
  if (!m) return null;
  const iso = `${m[3]}-${pad2(Number(m[2]))}-${pad2(Number(m[1]))}`;
  return isValidIsoDate(iso) ? iso : null;
}

/**
 * Report date of a project update: the last day of the report's quarter, but never later
 * than today (the generator may pick the current, unfinished quarter). Falls back to today
 * when the quarter cannot be parsed.
 */
function projectReportDate(quarter: string, now: Date): string {
  const today = isoToday(now);
  const m = /^Q([1-4])\s+(\d{4})$/.exec(quarter.trim());
  if (!m) return today;
  const quarterEnd = ["03-31", "06-30", "09-30", "12-31"][Number(m[1]) - 1];
  const end = `${m[2]}-${quarterEnd}`;
  return end < today ? end : today;
}

// --- Known metadata -----------------------------------------------------------

function emptyMetadata(reportType: ReportType): ReportMetadata {
  const metadata: ReportMetadata = {};
  for (const name of METADATA_FIELD_NAMES[reportType]) metadata[name] = null;
  return metadata;
}

/**
 * Map the generation parameters to typed metadata. Pure: no LLM call, no I/O.
 * Fields the parameters cannot supply stay null (see completeMetadata()).
 *
 * Decisions (see plans/generate-document-plan.md, sub-task 2):
 * - Dates are ISO YYYY-MM-DD.
 * - doctor_visit.severity_level = String(params.severity) ("1".."5"); the doctor-visit KB
 *   filters and breakdown chart read this field.
 * - social_services_visit.location = "{municipality}, {country}" as in the samples.
 * - project_update.report_date = end of the quarter, capped to today (see projectReportDate).
 * - title: doctor_visit "{location} - {date}", traffic_incident "{municipality} - {date}",
 *   building_inspection "{building_type} - {municipality} - {date}",
 *   project_update "{project_title} - {quarter}",
 *   social_services_visit "{visit_type} - {location} - {date}".
 *
 * @param filename Name of the generated .md file, stored in `document`.
 * @param now Injectable clock for tests.
 */
export function buildKnownMetadata(
  request: ReportRequest,
  filename: string,
  now: Date = new Date()
): ReportMetadata {
  const metadata = emptyMetadata(request.reportType);
  metadata.document = filename;
  metadata.document_type = request.reportType;

  switch (request.reportType) {
    case REPORT_TYPE_DOCTOR_VISIT: {
      const p = request.params as DoctorVisitParams;
      const visitDate = toIsoDate(p.date) ?? p.date;
      metadata.visit_date = visitDate;
      metadata.location = p.location;
      metadata.patient_age = p.patient_age;
      metadata.patient_gender = p.patient_gender;
      metadata.severity_level = String(p.severity);
      metadata.title = `${p.location} - ${visitDate}`;
      break;
    }
    case REPORT_TYPE_TRAFFIC_INCIDENT: {
      const p = request.params as TrafficIncidentParams;
      const incidentDate = toIsoDate(p.date) ?? p.date;
      metadata.incident_date = incidentDate;
      metadata.municipality = p.municipality;
      metadata.number_of_vehicles = p.number_of_vehicles;
      metadata.weather_conditions = p.weather_conditions;
      metadata.title = `${p.municipality} - ${incidentDate}`;
      break;
    }
    case REPORT_TYPE_BUILDING_INSPECTION: {
      const p = request.params as BuildingInspectionParams;
      const inspectionDate = toIsoDate(p.inspection_date) ?? p.inspection_date;
      metadata.inspection_date = inspectionDate;
      metadata.country = p.country;
      metadata.municipality = p.municipality;
      metadata.building_type = p.building_type;
      metadata.construction_year = p.construction_year;
      metadata.title = `${p.building_type} - ${p.municipality} - ${inspectionDate}`;
      break;
    }
    case REPORT_TYPE_PROJECT_UPDATE: {
      const p = request.params as ProjectUpdateParams;
      metadata.project_title = p.project_name;
      metadata.quarter = p.quarter;
      metadata.report_date = projectReportDate(p.quarter, now);
      metadata.title = `${p.project_name} - ${p.quarter}`;
      break;
    }
    case REPORT_TYPE_SOCIAL_SERVICES_VISIT: {
      const p = request.params as SocialServicesVisitParams;
      const visitDate = toIsoDate(p.date) ?? p.date;
      const location = `${p.municipality}, ${p.country}`;
      metadata.visit_date = visitDate;
      metadata.location = location;
      metadata.visit_type = p.visit_type;
      metadata.case_severity = p.case_severity;
      metadata.title = `${p.visit_type} - ${location} - ${visitDate}`;
      break;
    }
    default:
      throw new Error(`Unknown report type: ${String(request.reportType)}`);
  }
  return metadata;
}

/** Fillable fields of the report type that are still null in `known`. */
export function getMissingFields(reportType: ReportType, known: ReportMetadata): FieldSpec[] {
  return FILLABLE_FIELDS[reportType].filter((f) => known[f.name] === null || known[f.name] === undefined);
}
