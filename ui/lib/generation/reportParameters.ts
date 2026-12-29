import { fillPrompt } from "./reportTemplates";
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

/** Number of days back from today that random dates may fall (0..14, inclusive). */
export const DATE_WINDOW_DAYS = 14;

export const municipalities: readonly string[] = [
  "Alajärvi", "Alavieska", "Alavus", "Asikkala", "Askola", "Aura", "Akaa", "Brändö", "Eckerö", "Enonkoski",
  "Enontekiö", "Espoo", "Eura", "Eurajoki", "Evijärvi", "Finström", "Forssa", "Föglö", "Geta", "Haapajärvi",
  "Haapavesi", "Hailuoto", "Halsua", "Hamina", "Hammarland", "Hankasalmi", "Hanko", "Harjavalta", "Hartola",
  "Hattula", "Hausjärvi", "Heinävesi", "Helsinki", "Vantaa", "Hirvensalmi", "Hollola", "Huittinen", "Humppila",
  "Hyrynsalmi", "Hyvinkää", "Hämeenkyrö", "Hämeenlinna", "Heinola", "Ii", "Iisalmi", "Iitti", "Ikaalinen",
  "Ilmajoki", "Ilomantsi", "Inari", "Inkoo", "Isojoki", "Isokyrö", "Imatra", "Janakkala", "Joensuu", "Jokioinen",
  "Jomala", "Joroinen", "Joutsa", "Juuka", "Juupajoki", "Juva", "Jyväskylä", "Jämijärvi", "Jämsä", "Järvenpää",
  "Kaarina", "Kaavi", "Kajaani", "Kalajoki", "Kangasala", "Kangasniemi", "Kankaanpää", "Kannonkoski", "Kannus",
  "Karijoki", "Karkkila", "Karstula", "Karvia", "Kaskinen", "Kauhajoki", "Kauhava", "Kauniainen", "Kaustinen",
  "Keitele", "Kemi", "Keminmaa", "Kempele", "Kerava", "Keuruu", "Kihniö", "Kinnula", "Kirkkonummi", "Kitee",
  "Kittilä", "Kiuruvesi", "Kivijärvi", "Kokemäki", "Kokkola", "Kolari", "Konnevesi", "Kontiolahti", "Korsnäs",
  "Koski Tl", "Kotka", "Kouvola", "Kristiinankaupunki", "Kruunupyy", "Kuhmo", "Kuhmoinen", "Kumlinge", "Kuopio",
  "Kuortane", "Kurikka", "Kustavi", "Kuusamo", "Outokumpu", "Kyyjärvi", "Kärkölä", "Kärsämäki", "Kökar",
  "Kemijärvi", "Kemiönsaari", "Lahti", "Laihia", "Laitila", "Lapinlahti", "Lappajärvi", "Lappeenranta",
  "Lapinjärvi", "Lapua", "Laukaa", "Lemi", "Lemland", "Lempäälä", "Leppävirta", "Lestijärvi", "Lieksa", "Lieto",
  "Liminka", "Liperi", "Loimaa", "Loppi", "Loviisa", "Luhanka", "Lumijoki", "Lumparland", "Luoto", "Luumäki",
  "Lohja", "Parainen", "Maalahti", "Maarianhamina", "Marttila", "Masku", "Merijärvi", "Merikarvia", "Miehikkälä",
  "Mikkeli", "Muhos", "Multia", "Muonio", "Mustasaari", "Muurame", "Mynämäki", "Myrskylä", "Mäntsälä",
  "Mäntyharju", "Mänttä-Vilppula", "Naantali", "Nakkila", "Nivala", "Nokia", "Nousiainen", "Nurmes", "Nurmijärvi",
  "Närpiö", "Orimattila", "Oripää", "Orivesi", "Oulainen", "Oulu", "Padasjoki", "Paimio", "Paltamo", "Parikkala",
  "Parkano", "Pelkosenniemi", "Perho", "Petäjävesi", "Pieksämäki", "Pielavesi", "Pietarsaari", "Pedersören kunta",
  "Pihtipudas", "Pirkkala", "Polvijärvi", "Pomarkku", "Pori", "Pornainen", "Posio", "Pudasjärvi", "Pukkila",
  "Punkalaidun", "Puolanka", "Puumala", "Pyhtää", "Pyhäjoki", "Pyhäjärvi", "Pyhäntä", "Pyhäranta", "Pälkäne",
  "Pöytyä", "Porvoo", "Raahe", "Raisio", "Rantasalmi", "Ranua", "Rauma", "Rautalampi", "Rautavaara", "Rautjärvi",
  "Reisjärvi", "Riihimäki", "Ristijärvi", "Rovaniemi", "Ruokolahti", "Ruovesi", "Rusko", "Rääkkylä", "Raasepori",
  "Saarijärvi", "Salla", "Salo", "Saltvik", "Sauvo", "Savitaipale", "Savonlinna", "Savukoski", "Seinäjoki", "Sievi",
  "Siikainen", "Siikajoki", "Siilinjärvi", "Simo", "Sipoo", "Siuntio", "Sodankylä", "Soini", "Somero", "Sonkajärvi",
  "Sotkamo", "Sottunga", "Sulkava", "Sund", "Suomussalmi", "Suonenjoki", "Sysmä", "Säkylä", "Vaala", "Sastamala",
  "Siikalatva", "Taipalsaari", "Taivalkoski", "Taivassalo", "Tammela", "Tampere", "Tervo", "Tervola", "Teuva",
  "Tohmajärvi", "Toholampi", "Toivakka", "Tornio", "Turku", "Pello", "Tuusniemi", "Tuusula", "Tyrnävä", "Ulvila",
  "Urjala", "Utajärvi", "Utsjoki", "Uurainen", "Uusikaarlepyy", "Uusikaupunki", "Vaasa", "Valkeakoski", "Varkaus",
  "Vehmaa", "Vesanto", "Vesilahti", "Veteli", "Vieremä", "Vihti", "Viitasaari", "Vimpeli", "Virolahti", "Virrat",
  "Vårdö", "Vöyri", "Ylitornio", "Ylivieska", "Ylöjärvi", "Ypäjä", "Ähtäri", "Äänekoski",
];

// --- Random helpers ---------------------------------------------------------

/** Random integer between min and max, both inclusive (Python `random.randint`). */
function randomInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

/** Random element of a non-empty list (Python `random.choice`). */
function choice<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Random date between today and `daysBeforeNow` days ago (inclusive),
 * formatted DD.MM.YYYY.
 */
export function randomPastDate(daysBeforeNow: number = DATE_WINDOW_DAYS): string {
  const date = new Date();
  date.setDate(date.getDate() - randomInt(0, daysBeforeNow));
  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()}`;
}

/** Random year between startYear and the current year (inclusive). */
export function randomYear(startYear: number): number {
  return randomInt(startYear, new Date().getFullYear());
}

// --- Pickers ----------------------------------------------------------------

export function getIndustry(): string {
  const industries = [
    "Manufacturing", "Healthcare", "Finance", "Retail", "Energy",
    "Telecommunications", "Transportation", "Education", "Government",
    "Pharmaceuticals", "Construction", "Utilities", "Insurance", "Technology",
  ];
  return choice(industries);
}

const PROJECT_NAMES: Record<string, string[]> = {
  Manufacturing: [
    "Factory Automation Overhaul", "ERP Modernization Program",
    "Smart Supply Chain Deployment", "Lean Manufacturing Initiative",
  ],
  Healthcare: [
    "Electronic Health Record Migration", "Patient Portal Implementation",
    "Medical Device Integration Rollout", "Hospital Expansion Project",
  ],
  Finance: [
    "Core Banking Platform Upgrade", "AI-Powered Fraud Detection System",
    "Regulatory Compliance Automation", "Wealth Management Suite Deployment",
  ],
  Retail: [
    "Omnichannel Sales System Launch", "POS System Replacement",
    "Warehouse Digitization Project", "Customer Loyalty Platform Upgrade",
  ],
  Energy: [
    "Smart Grid Rollout", "Green Hydrogen Plant Construction",
    "Pipeline Monitoring System Deployment", "Carbon Capture Pilot Project",
  ],
  Telecommunications: [
    "5G Tower Infrastructure Buildout", "Fiber Network Expansion",
    "Billing System Replacement", "Customer Self-Service Portal Upgrade",
  ],
  Transportation: [
    "Fleet Management Platform Implementation", "Airport Baggage System Upgrade",
    "Autonomous Vehicle Pilot", "Rail Scheduling Optimization",
  ],
  Education: [
    "Digital Classroom Initiative", "Student Records Modernization",
    "Learning Analytics Platform Deployment", "Campus WiFi Upgrade",
  ],
  Government: [
    "Public Records Digitization", "Smart City Infrastructure Pilot",
    "Civic Engagement Platform", "Cybersecurity Modernization Program",
  ],
  Pharmaceuticals: [
    "Clinical Trial Data Platform", "Regulatory Submissions Portal",
    "Drug Manufacturing Quality System", "Laboratory Equipment Upgrade",
  ],
  Construction: [
    "High-Rise Residential Project", "Urban Transit Hub Construction",
    "Modular Housing Development", "New Logistics Center Build",
  ],
  Utilities: [
    "Smart Meter Installation", "Power Grid Resilience Upgrade",
    "Water Treatment Plant Renovation", "Outage Management System Implementation",
  ],
  Insurance: [
    "Claims Automation Engine", "Policy Admin System Modernization",
    "Risk Modeling Platform Rollout", "Customer Portal Migration",
  ],
  Technology: [
    "Cloud Migration Project", "AI Recommendation Engine",
    "Enterprise SaaS Platform Development", "DevOps Toolchain Rollout",
  ],
};

export function getProjectName(industry: string): string {
  return choice(PROJECT_NAMES[industry] ?? ["Generic Strategic Initiative"]);
}

export function getQuarter(): string {
  const currentYear = new Date().getFullYear();
  const year = randomInt(currentYear - 2, currentYear);
  const quarter = choice(["Q1", "Q2", "Q3", "Q4"]);
  return `${quarter} ${year}`;
}

export function getProjectStage(): string {
  const stages = [
    "Initiation", "Requirements Gathering", "Design Phase", "Procurement",
    "Implementation", "System Integration", "Testing", "Deployment",
    "Go-Live", "Post-Go-Live Support", "Monitoring & Evaluation", "Project Closure",
  ];
  return choice(stages);
}

const COMMON_BLOCKERS: Record<string, string[]> = {
  default: [
    "Budget overruns", "Staff turnover", "Regulatory delays",
    "Stakeholder misalignment", "Scope creep", "Vendor delays",
    "Integration issues", "Lack of executive support", "Insufficient training",
    "Late deliverables", "Data quality issues", "Procurement holdup",
  ],
  Construction: [
    "Weather-related delays", "Permit approval delays", "Equipment shortages",
    "Labor union disputes", "Site contamination discovered",
  ],
  Healthcare: [
    "EHR integration issues", "HIPAA compliance challenges",
    "Clinical staff resistance", "Device certification delays",
  ],
  Finance: [
    "Compliance scope changes", "Data privacy concerns",
    "Delayed third-party audits", "Legacy system constraints",
  ],
  Energy: [
    "Environmental review holdups", "Specialized labor shortage",
    "Permit delays", "Supply chain instability", "On-site safety incidents",
  ],
};

export function getPrimaryBlocker(industry: string): string {
  const blockers = [...(COMMON_BLOCKERS[industry] ?? []), ...COMMON_BLOCKERS.default];
  return choice(blockers);
}

export function getVisitType(): string {
  const visitTypes = [
    "Child welfare check",
    "Elderly care follow-up",
    "Domestic violence risk assessment",
    "Post-hospital discharge visit",
    "Substance abuse support visit",
    "Disability support assessment",
    "Foster family evaluation",
    "Homeless outreach visit",
    "Parental capacity evaluation",
    "Routine family wellbeing visit",
    "Mental health monitoring visit",
    "Newborn and infant safety visit",
    "Unaccompanied minor intake assessment",
    "Follow-up on school truancy report",
    "Household financial hardship review",
    "Immigration case monitoring visit",
    "Family reunification progress check",
    "At-risk youth intervention visit",
    "Refugee integration support visit",
    "Domestic relocation follow-up",
    "Emergency housing verification",
    "Post-abuse recovery support visit",
    "Veteran support service check-in",
    "Support plan review meeting",
    "Juvenile probation compliance visit",
    "Social reintegration assessment",
    "Child visitation supervision report",
    "Safety plan monitoring visit",
    "Parenting education follow-up",
    "Youth mentoring program assessment",
  ];
  return choice(visitTypes);
}

export function getHouseholdComposition(): string {
  const compositions = [
    "Single mother with three children",
    "Elderly couple living independently",
    "Young adult living alone",
    "Single father with one child",
    "Grandparents caring for grandchildren",
    "Married couple with four children",
    "Teenager in foster care",
    "Mother and newborn infant",
    "Two adult siblings sharing housing",
    "Single adult with physical disability",
    "Elderly woman with early dementia symptoms",
    "Separated couple with shared custody",
    "Unaccompanied minor in temporary housing",
    "Family of five in subsidized apartment",
    "Adult living with severe mental health condition",
    "Young couple expecting their first child",
    "Disabled adult and live-in caregiver",
    "Woman recovering from domestic abuse",
    "Teenager with school attendance issues",
    "Immigrant family recently relocated",
    "Parent with substance use disorder and children",
    "Elderly man living with adult daughter",
    "Refugee family in temporary accommodation",
    "Teenage mother and infant living with parents",
    "Rehabilitated ex-offender reintegrating into society",
    "Multi-generational household with financial difficulties",
    "Single adult with intellectual disability",
    "Two-parent household with reported neglect case",
    "Transitional housing residents post-rehabilitation",
    "Family with history of chronic domestic violence",
    "Cohabiting couple with mental health challenges",
    "Single caregiver supporting elderly parent with dementia",
    "Child living with non-custodial relative",
    "Youth aging out of foster system",
    "Blended family with recent custody changes",
  ];
  return choice(compositions);
}

/** Weighted pick (Python `random.choices` with weights, k=1). */
export function getCaseSeverity(): string {
  const severities = ["Low", "Moderate", "High", "Urgent", "Critical"];
  const weights = [0.35, 0.35, 0.15, 0.10, 0.05];
  let r = Math.random() * weights.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < severities.length; i++) {
    r -= weights[i];
    if (r < 0) return severities[i];
  }
  return severities[severities.length - 1];
}

// --- Parameter creators -----------------------------------------------------

export function createDoctorVisitParams(): DoctorVisitParams {
  const severityLevels = [1, 2, 3, 4, 5];
  const patientGender: Array<"male" | "female"> = ["male", "female"];
  return {
    location: choice(municipalities),
    date: randomPastDate(),
    patient_age: randomInt(1, 105),
    patient_gender: choice(patientGender),
    // Key is "severity" to match the {severity} placeholder in the prompt template.
    severity: choice(severityLevels),
  };
}

export function createTrafficIncidentParams(): TrafficIncidentParams {
  const numberOfVehicles = [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
                            3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 5, 6, 7, 8, 9, 10, 11];
  const timeOfDay = ["night", "morning", "day", "evening"];
  const weatherConditions = [
    "Clear and sunny", "Overcast", "Light rain", "Heavy rain", "Foggy",
    "Snowy", "Icy roads", "Windy with gusts", "Thunderstorm",
    "Dry but cold", "Wet and slippery", "Mixed snow and rain",
  ];
  return {
    municipality: choice(municipalities),
    country: "Finland",
    date: randomPastDate(),
    number_of_vehicles: choice(numberOfVehicles),
    time_of_day: choice(timeOfDay),
    weather_conditions: choice(weatherConditions),
  };
}

export function createBuildingInspectionParams(): BuildingInspectionParams {
  const buildingType = ["residential", "commercial", "industrial", "public"];
  return {
    municipality: choice(municipalities),
    country: "Finland",
    inspection_date: randomPastDate(),
    construction_year: randomYear(1970),
    building_type: choice(buildingType),
  };
}

export function createProjectUpdateParams(): ProjectUpdateParams {
  const industry = getIndustry();
  return {
    industry,
    quarter: getQuarter(),
    primary_blocker: getPrimaryBlocker(industry),
    project_name: getProjectName(industry),
    project_stage: getProjectStage(),
  };
}

export function createSocialServicesVisitParams(): SocialServicesVisitParams {
  return {
    municipality: choice(municipalities),
    country: "Finland",
    date: randomPastDate(),
    case_severity: getCaseSeverity(),
    household_composition: getHouseholdComposition(),
    visit_type: getVisitType(),
  };
}

/**
 * Create random parameters for a report type and the filled prompt.
 * Server-side use only (uses Math.random and the current date).
 */
export function createRequest<T extends ReportType>(reportType: T): ReportRequest<T> {
  let params: unknown;
  switch (reportType) {
    case REPORT_TYPE_DOCTOR_VISIT:
      params = createDoctorVisitParams();
      break;
    case REPORT_TYPE_TRAFFIC_INCIDENT:
      params = createTrafficIncidentParams();
      break;
    case REPORT_TYPE_BUILDING_INSPECTION:
      params = createBuildingInspectionParams();
      break;
    case REPORT_TYPE_PROJECT_UPDATE:
      params = createProjectUpdateParams();
      break;
    case REPORT_TYPE_SOCIAL_SERVICES_VISIT:
      params = createSocialServicesVisitParams();
      break;
    default:
      throw new Error(`Unknown report type: ${String(reportType)}`);
  }
  const typed = params as ReportRequest<T>["params"];
  return {
    reportType,
    params: typed,
    prompt: fillPrompt(reportType, typed as unknown as Record<string, string | number>),
  };
}
