// Sanity check for ui/lib/generation (run from ui/: `node scripts/check-generation.mjs`).
// 1. Every {placeholder} in every prompt template is covered by the generated parameters.
// 2. Every generated date is DD.MM.YYYY and falls 0-14 days before today.
// 3. The prompt templates match local/report-generator.py verbatim (needs `python` on PATH;
//    skipped with a warning when it is not available).
// 4. buildKnownMetadata() output has exactly the fields of the Java *Metadata records,
//    ISO dates, the expected titles and the expected null/non-null fields.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(tmpdir(), "generation-check-"));

for (const name of ["reportTypes", "reportTemplates", "reportParameters", "metadataMapping"]) {
  const source = readFileSync(join(root, "lib", "generation", `${name}.ts`), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  });
  writeFileSync(join(outDir, `${name}.mjs`), outputText.replace(/from "\.\/(\w+)"/g, 'from "./$1.mjs"'));
}

const load = (name) => import(pathToFileURL(join(outDir, `${name}.mjs`)).href);
const types = await load("reportTypes");
const templates = await load("reportTemplates");
const parameters = await load("reportParameters");
const mapping = await load("metadataMapping");

let failures = 0;
const fail = (msg) => {
  failures++;
  console.error(`FAIL: ${msg}`);
};

const DATE_KEYS = ["date", "inspection_date"];
const DAY_MS = 24 * 60 * 60 * 1000;

for (const reportType of types.AVAILABLE_REPORT_TYPES) {
  for (let i = 0; i < 300; i++) {
    const { params, prompt } = parameters.createRequest(reportType);
    for (const name of templates.getTemplatePlaceholders(templates.PROMPT_TEMPLATES[reportType])) {
      if (!(name in params)) fail(`${reportType}: placeholder {${name}} has no parameter`);
    }
    if (/\{[A-Za-z_]+\}/.test(prompt)) fail(`${reportType}: unfilled placeholder in prompt`);
    for (const key of DATE_KEYS) {
      if (!(key in params)) continue;
      const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(params[key]);
      if (!m) {
        fail(`${reportType}: ${key}="${params[key]}" is not DD.MM.YYYY`);
        continue;
      }
      const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const daysBack = Math.round((today.getTime() - d.getTime()) / DAY_MS);
      if (daysBack < 0 || daysBack > 14) fail(`${reportType}: ${key}=${params[key]} is ${daysBack} days back`);
    }
  }
}

// Typed metadata mapping.
const JAVA_RECORDS = {
  doctor_visit: "DoctorVisitMetadata",
  traffic_incident: "TrafficIncidentMetadata",
  building_inspection: "BuildingInspectionMetadata",
  project_update: "ProjectUpdateMetadata",
  social_services_visit: "SocialServicesVisitMetadata",
};
// Fields the parameters must supply (non-null) per type; all other fields must be null.
const KNOWN_FIELDS = {
  doctor_visit: ["document", "document_type", "visit_date", "location", "patient_age", "patient_gender", "severity_level", "title"],
  traffic_incident: ["document", "document_type", "incident_date", "municipality", "number_of_vehicles", "weather_conditions", "title"],
  building_inspection: ["document", "document_type", "inspection_date", "country", "municipality", "building_type", "construction_year", "title"],
  project_update: ["document", "document_type", "project_title", "quarter", "report_date", "title"],
  social_services_visit: ["document", "document_type", "visit_date", "location", "visit_type", "case_severity", "title"],
};
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const FILENAME = "test_file.md";

for (const reportType of types.AVAILABLE_REPORT_TYPES) {
  const javaPath = join(
    root, "..", "ingestion-openliberty", "src", "main", "java", "lab", "aidemo", "ingestion", "model",
    `${JAVA_RECORDS[reportType]}.java`
  );
  const javaFields = [...readFileSync(javaPath, "utf8").matchAll(/@JsonProperty\("(\w+)"\)/g)].map((m) => m[1]);
  if (JSON.stringify(javaFields) !== JSON.stringify(mapping.METADATA_FIELD_NAMES[reportType])) {
    fail(`${reportType}: METADATA_FIELD_NAMES differ from ${JAVA_RECORDS[reportType]}.java`);
  }
  // Every fillable field must be a real record field.
  for (const spec of mapping.FILLABLE_FIELDS[reportType]) {
    if (!javaFields.includes(spec.name)) fail(`${reportType}: fillable field ${spec.name} is not in the Java record`);
  }

  for (let i = 0; i < 300; i++) {
    const request = parameters.createRequest(reportType);
    const md = mapping.buildKnownMetadata(request, FILENAME);
    if (JSON.stringify(Object.keys(md)) !== JSON.stringify(javaFields)) {
      fail(`${reportType}: metadata keys differ from the Java record`);
      break;
    }
    for (const [key, value] of Object.entries(md)) {
      const expectKnown = KNOWN_FIELDS[reportType].includes(key);
      if (expectKnown && value === null) fail(`${reportType}: ${key} should be set from parameters`);
      if (!expectKnown && value !== null) fail(`${reportType}: ${key} should be null, got ${JSON.stringify(value)}`);
      if (key.endsWith("_date") && value !== null && !ISO.test(value)) fail(`${reportType}: ${key}="${value}" is not ISO`);
    }
    if (md.document !== FILENAME || md.document_type !== reportType) fail(`${reportType}: document/document_type wrong`);
    if (typeof md.title !== "string" || md.title.includes("undefined") || md.title.includes("null")) {
      fail(`${reportType}: bad title "${md.title}"`);
    }
    if (reportType === "doctor_visit" && md.severity_level !== String(request.params.severity)) {
      fail("doctor_visit: severity_level is not the string of params.severity");
    }
    if (reportType === "project_update") {
      const today = new Date();
      const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      if (md.report_date > todayIso) fail(`project_update: report_date ${md.report_date} is in the future`);
    }
  }
}

// Fixed examples: conversion, title format and project report date rule.
const fixed = mapping.buildKnownMetadata(
  { reportType: "doctor_visit", prompt: "", params: { location: "Nivala", date: "05.03.2026", patient_age: 90, patient_gender: "male", severity: 2 } },
  "f.md"
);
if (fixed.visit_date !== "2026-03-05" || fixed.title !== "Nivala - 2026-03-05" || fixed.severity_level !== "2") {
  fail(`doctor_visit fixed example wrong: ${JSON.stringify(fixed)}`);
}
const pu = (quarter, now) =>
  mapping.buildKnownMetadata(
    { reportType: "project_update", prompt: "", params: { industry: "x", quarter, primary_blocker: "b", project_name: "P", project_stage: "s" } },
    "f.md",
    now
  );
if (pu("Q2 2025", new Date(2026, 4, 10)).report_date !== "2025-06-30") fail("project_update: past quarter should end on 2025-06-30");
if (pu("Q2 2026", new Date(2026, 4, 10)).report_date !== "2026-05-10") fail("project_update: current quarter should be capped to today");
if (mapping.toIsoDate("31.02.2026") !== null || mapping.toIsoDate("2026-03-05") !== null) fail("toIsoDate should reject invalid input");

// Verbatim check against the Python script.
try {
  const py = `
import importlib.util, json
spec = importlib.util.spec_from_file_location("rg", r"${join(root, "..", "local", "report-generator.py").replace(/\\/g, "\\\\")}")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
print(json.dumps({"templates": m.PROMPT_TEMPLATES, "municipalities": m.municipalities}, ensure_ascii=False))
`;
  const python = JSON.parse(
    execFileSync("python", ["-X", "utf8", "-c", py], { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 })
  );
  for (const reportType of types.AVAILABLE_REPORT_TYPES) {
    if (python.templates[reportType] !== templates.PROMPT_TEMPLATES[reportType]) {
      fail(`${reportType}: template differs from local/report-generator.py`);
    }
  }
  if (JSON.stringify(python.municipalities) !== JSON.stringify(parameters.municipalities)) {
    fail("municipalities differ from local/report-generator.py");
  }
} catch (err) {
  console.warn(`WARN: skipped Python comparison (${err.message.split("\n")[0]})`);
}

if (failures > 0) {
  console.error(`${failures} check(s) failed.`);
  process.exit(1);
}
console.log("generation checks passed");
