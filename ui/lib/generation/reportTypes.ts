/**
 * Report types for synthetic document generation.
 * Port of the report-type constants in local/report-generator.py.
 * The report-type string equals the knowledge base `storedCategory`.
 */

export const REPORT_TYPE_DOCTOR_VISIT = "doctor_visit";
export const REPORT_TYPE_TRAFFIC_INCIDENT = "traffic_incident";
export const REPORT_TYPE_BUILDING_INSPECTION = "building_inspection";
export const REPORT_TYPE_PROJECT_UPDATE = "project_update";
export const REPORT_TYPE_SOCIAL_SERVICES_VISIT = "social_services_visit";

export const AVAILABLE_REPORT_TYPES = [
  REPORT_TYPE_DOCTOR_VISIT,
  REPORT_TYPE_TRAFFIC_INCIDENT,
  REPORT_TYPE_BUILDING_INSPECTION,
  REPORT_TYPE_PROJECT_UPDATE,
  REPORT_TYPE_SOCIAL_SERVICES_VISIT,
] as const;

export type ReportType = (typeof AVAILABLE_REPORT_TYPES)[number];

/** Parameters of a doctor visit. `date` and `severity` match the prompt placeholders. */
export interface DoctorVisitParams {
  location: string;
  /** DD.MM.YYYY */
  date: string;
  patient_age: number;
  patient_gender: "male" | "female";
  severity: number;
}

export interface TrafficIncidentParams {
  municipality: string;
  country: string;
  /** DD.MM.YYYY */
  date: string;
  number_of_vehicles: number;
  time_of_day: string;
  weather_conditions: string;
}

export interface BuildingInspectionParams {
  municipality: string;
  country: string;
  /** DD.MM.YYYY */
  inspection_date: string;
  construction_year: number;
  building_type: string;
}

export interface ProjectUpdateParams {
  industry: string;
  quarter: string;
  primary_blocker: string;
  project_name: string;
  project_stage: string;
}

export interface SocialServicesVisitParams {
  municipality: string;
  country: string;
  /** DD.MM.YYYY */
  date: string;
  case_severity: string;
  household_composition: string;
  visit_type: string;
}

export interface ReportParamsByType {
  doctor_visit: DoctorVisitParams;
  traffic_incident: TrafficIncidentParams;
  building_inspection: BuildingInspectionParams;
  project_update: ProjectUpdateParams;
  social_services_visit: SocialServicesVisitParams;
}

export type ReportParams = ReportParamsByType[ReportType];

export interface ReportRequest<T extends ReportType = ReportType> {
  reportType: T;
  params: ReportParamsByType[T];
  /** The prompt with all placeholders filled. */
  prompt: string;
}

export function isReportType(value: string): value is ReportType {
  return (AVAILABLE_REPORT_TYPES as readonly string[]).includes(value);
}

/**
 * Map a knowledge base slug, id or stored category
 * (e.g. "doctor-visit" or "doctor_visit") to its report type.
 * Returns undefined for knowledge bases that have no generator (custom KBs).
 */
export function getReportType(kbSlugOrCategory: string): ReportType | undefined {
  const normalized = kbSlugOrCategory.replace(/-/g, "_");
  return isReportType(normalized) ? normalized : undefined;
}
