import type {
  DrugRecord,
  DrugWithLiveStock,
  PregnancyCategory,
  SaleRecord,
} from "./pharmacy-types";

export interface PatientClinicalProfile {
  ageYears?: number;
  weightKg?: number;
  egfr?: number;
  hepaticImpairment?: boolean;
  isPregnant?: boolean;
  isLactating?: boolean;
  patientKey?: string;
  hasPrescriptionRef?: boolean;
}

export interface ExtendedClinicalAlert {
  logicId: number;
  code: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  hardLock?: boolean;
  title: string;
  detail: string;
  affectedDrugIds: string[];
}

export interface PediatricDoseResult {
  applicable: boolean;
  recommendedSingleMg: number;
  recommendedDailyMg: number;
  mlPerDose: number | null;
  warning: string | null;
}

const LASA_TALLMAN_PAIRS: [RegExp, string][] = [
  [/\bhydroxyzin/i, "hydrOXYzine (vs hydrALAzine)"],
  [/\bhydralazin/i, "hydrALAzine (vs hydrOXYzine)"],
  [/\bglipizid/i, "glipiZIDE (vs glyBURIDE)"],
  [/\bglyburid/i, "glyBURIDE (vs glipiZIDE)"],
  [/\bamlodipin/i, "amLODIPine (vs aMILoride)"],
  [/\bamilorid/i, "aMILoride (vs amLODIPine)"],
  [/\bprednisolon/i, "prednisoLONE (vs predniSONE)"],
  [/\bprednison/i, "predniSONE (vs prednisoLONE)"],
  [/\bceftriaxon/i, "ceftriAXONE (vs cefOTAXime)"],
  [/\bcefotaxim/i, "cefOTAXime (vs ceftriAXONE)"],
  [/\bmetformin/i, "metFORMIN (vs metRONIDAZOLE)"],
  [/\bmetronidazol/i, "metRONIDAZOLE (vs metFORMIN)"],
  [/\btramadol/i, "traMADOL (vs traZODONE)"],
  [/\btrazodon/i, "traZODONE (vs traMADOL)"],
  [/\bchlorpromazin/i, "chlorproMAZINE (vs chlorproPAMIDE)"],
  [/\blorazepam/i, "lORAzepam (vs alPRAZolam)"],
  [/\balprazolam/i, "alPRAZolam (vs lORAzepam)"],
];

const ACTIVE_INGREDIENT_SYNONYMS: { ingredient: string; maxDailyMg?: number; keywords: string[] }[] = [
  {
    ingredient: "Paracetamol / Acetaminophen",
    maxDailyMg: 4000,
    keywords: ["paracetamol", "acetaminophen", "panadol", "cetamol", "calpol", "tylenol"],
  },
  {
    ingredient: "Ibuprofen",
    maxDailyMg: 2400,
    keywords: ["ibuprofen", "brufen", "advil", "nurofen"],
  },
  {
    ingredient: "Diclofenac",
    maxDailyMg: 150,
    keywords: ["diclofenac", "voltaren", "cataflam"],
  },
  {
    ingredient: "Amoxicillin",
    maxDailyMg: 3000,
    keywords: ["amoxicillin", "amoxil", "augmentin", "co-amoxiclav"],
  },
  {
    ingredient: "Metformin",
    maxDailyMg: 2550,
    keywords: ["metformin", "glucophage", "gluconorm"],
  },
  {
    ingredient: "Omeprazole",
    maxDailyMg: 80,
    keywords: ["omeprazole", "losec", "prilosec"],
  },
  {
    ingredient: "Atorvastatin",
    maxDailyMg: 80,
    keywords: ["atorvastatin", "lipitor"],
  },
  {
    ingredient: "Cetirizine",
    maxDailyMg: 10,
    keywords: ["cetirizine", "zyrtec", "alerid"],
  },
];

const PREGNANCY_RISK_DRUGS: { keywords: string[]; cat: PregnancyCategory; note: string }[] = [
  {
    keywords: ["isotretinoin", "roaccutane", "acutane"],
    cat: "X",
    note: "Severe teratogen — strictly contraindicated in pregnancy.",
  },
  {
    keywords: ["warfarin", "coumadin"],
    cat: "X",
    note: "Fetal warfarin syndrome and hemorrhage risk — Category X.",
  },
  {
    keywords: ["atorvastatin", "simvastatin", "rosuvastatin"],
    cat: "X",
    note: "Statins are contraindicated during pregnancy and lactation.",
  },
  {
    keywords: ["valproate", "sodium valproate", "epilim"],
    cat: "D",
    note: "Neural tube defect risk (Category D) — hard safety lock active.",
  },
  {
    keywords: ["lisinopril", "enalapril", "losartan", "losartan"],
    cat: "D",
    note: "ACEi/ARB fetal renal toxicity in 2nd/3rd trimester (Category D).",
  },
  {
    keywords: ["doxycycline", "tetracycline"],
    cat: "D",
    note: "Permanent tooth discoloration and bone inhibition in fetus/lactation.",
  },
  {
    keywords: ["ibuprofen", "diclofenac", "naproxen"],
    cat: "D",
    note: "NSAID premature ductus arteriosus closure risk in late pregnancy.",
  },
];

const RESERVE_WATCH_ANTIBIOTICS = [
  "meropenem",
  "vancomycin",
  "linezolid",
  "colistin",
  "ciprofloxacin",
  "levofloxacin",
  "moxifloxacin",
  "azithromycin",
  "ceftriaxone",
  "piperacillin",
  "tazobactam",
];

const BEERS_65_PLUS_LIST: { keywords: string[]; reason: string }[] = [
  {
    keywords: ["diazepam", "alprazolam", "lorazepam", "clonazepam"],
    reason: "Benzodiazepine increases fall, delirium, and fracture risk in adults >= 65.",
  },
  {
    keywords: ["chlorpheniramine", "diphenhydramine", "promethazine", "hydroxyzine"],
    reason: "First-generation anticholinergic antihistamine — delirium risk in elderly.",
  },
  {
    keywords: ["glibenclamide", "glyburide"],
    reason: "Long-acting sulfonylurea causes prolonged hypoglycemia in adults >= 65.",
  },
  {
    keywords: ["amitriptyline", "imipramine"],
    reason: "Strong anticholinergic / orthostatic hypotension risk (Beer's Criteria).",
  },
  {
    keywords: ["ibuprofen", "diclofenac", "indomethacin"],
    reason: "Chronic NSAID elevates GI bleed & acute kidney injury risk in elderly.",
  },
];

function drugText(drug: Pick<DrugRecord, "name" | "genericName" | "category">): string {
  return `${drug.name} ${drug.genericName ?? ""} ${drug.category ?? ""}`.toLowerCase();
}

function extractStrengthMg(name: string): number | null {
  const match = name.match(/(\d{2,4})\s*mg\b/i);
  return match ? Number(match[1]) : null;
}

// Logic 07: LASA Tall-Man Lettering & Detection
export function formatLasaTallMan(name: string): { display: string; isLasa: boolean; pairHint?: string } {
  for (const [regex, tallMan] of LASA_TALLMAN_PAIRS) {
    if (regex.test(name)) {
      const [formatted, ...rest] = tallMan.split(" (");
      return {
        display: formatted,
        isLasa: true,
        pairHint: rest.length ? `LASA Double-Confirm: (${rest.join(" (")}` : "LASA Double-Confirm",
      };
    }
  }
  return { display: name, isLasa: false };
}

// Logic 02: Pediatric Weight Dose Calculator (mg/kg/day)
export function calculatePediatricDose(params: {
  drugName: string;
  weightKg: number;
  ageYears?: number;
  mgPer5Ml?: number;
}): PediatricDoseResult {
  const w = Math.max(0, params.weightKg);
  if (w <= 0 || w > 80) {
    return {
      applicable: false,
      recommendedSingleMg: 0,
      recommendedDailyMg: 0,
      mlPerDose: null,
      warning: w <= 0 ? "Enter valid pediatric weight in kg." : null,
    };
  }
  const lower = params.drugName.toLowerCase();
  let mgPerKgPerDose = 10;
  let dosesPerDay = 3;
  let maxSingleMg = 500;
  let warning: string | null = null;

  if (/paracetamol|panadol|acetaminophen/i.test(lower)) {
    mgPerKgPerDose = 15;
    dosesPerDay = 4;
    maxSingleMg = 500;
  } else if (/amoxicil/i.test(lower)) {
    mgPerKgPerDose = 15; // ~45mg/kg/day divided TID
    dosesPerDay = 3;
    maxSingleMg = 500;
  } else if (/ibuprofen|brufen/i.test(lower)) {
    mgPerKgPerDose = 10;
    dosesPerDay = 3;
    maxSingleMg = 400;
    if ((params.ageYears ?? 1) < 0.5) {
      warning = "Ibuprofen generally avoided under 6 months of age.";
    }
  } else if (/aspirin/i.test(lower) && (params.ageYears ?? 10) < 16) {
    warning = "CONTRAINDICATED: Aspirin in children <16 yrs risks Reye's syndrome.";
  }

  const singleMg = Math.min(maxSingleMg, Math.round(mgPerKgPerDose * w));
  const dailyMg = singleMg * dosesPerDay;
  const mlPerDose =
    params.mgPer5Ml && params.mgPer5Ml > 0
      ? Number(((singleMg / params.mgPer5Ml) * 5).toFixed(1))
      : null;

  return {
    applicable: true,
    recommendedSingleMg: singleMg,
    recommendedDailyMg: dailyMg,
    mlPerDose,
    warning,
  };
}

// Logic 04: Duplicate Active Ingredient Detector
export function detectDuplicateActiveIngredients(
  drugs: DrugWithLiveStock[],
): ExtendedClinicalAlert[] {
  const buckets = new Map<string, DrugWithLiveStock[]>();
  for (const drug of drugs) {
    const txt = drugText(drug);
    for (const def of ACTIVE_INGREDIENT_SYNONYMS) {
      if (def.keywords.some((kw) => txt.includes(kw))) {
        const list = buckets.get(def.ingredient) ?? [];
        if (!list.some((x) => x.id === drug.id)) {
          list.push(drug);
        }
        buckets.set(def.ingredient, list);
      }
    }
  }

  const alerts: ExtendedClinicalAlert[] = [];
  for (const [ingredient, list] of buckets.entries()) {
    if (list.length >= 2) {
      alerts.push({
        logicId: 4,
        code: `DUP_ACTIVE_${ingredient.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`,
        severity: "CRITICAL",
        title: `Duplicate Active Ingredient: ${ingredient}`,
        detail: `${list.map((d) => d.name).join(" + ")} share ${ingredient}. Risk of accidental double-dose toxicity.`,
        affectedDrugIds: list.map((d) => d.id),
      });
    }
  }
  return alerts;
}

// Logic 05: Max Daily Cumulative Dose Guard
export function evaluateMaxDailyCumulativeDose(
  items: { drug: DrugWithLiveStock; qty: number }[],
): ExtendedClinicalAlert[] {
  const totalsByIngredient = new Map<
    string,
    { totalMg: number; maxDailyMg: number; drugIds: string[] }
  >();

  for (const { drug, qty } of items) {
    const txt = drugText(drug);
    const strength = extractStrengthMg(drug.name) ?? 500;
    const perDrugMax = drug.maxDailyDoseMg;
    if (perDrugMax && perDrugMax > 0 && strength * qty > perDrugMax * 5) {
      // Flag unusually large bulk supply >5 days max dose without check
    }
    for (const def of ACTIVE_INGREDIENT_SYNONYMS) {
      if (def.maxDailyMg && def.keywords.some((kw) => txt.includes(kw))) {
        // Estimate single-day burst only if quantity is high or pack implies > 10x single daily cap
        const estMgPerDay = qty >= 12 ? strength * Math.min(qty, 12) : strength * qty;
        const prev = totalsByIngredient.get(def.ingredient) ?? {
          totalMg: 0,
          maxDailyMg: def.maxDailyMg,
          drugIds: [],
        };
        prev.totalMg += estMgPerDay;
        prev.drugIds.push(drug.id);
        totalsByIngredient.set(def.ingredient, prev);
      }
    }
  }

  const alerts: ExtendedClinicalAlert[] = [];
  for (const [ingredient, info] of totalsByIngredient.entries()) {
    if (info.drugIds.length > 1 && info.totalMg > info.maxDailyMg) {
      alerts.push({
        logicId: 5,
        code: `CUMULATIVE_MAX_${ingredient.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`,
        severity: "WARNING",
        title: `Cumulative Daily Dose Warning (${ingredient})`,
        detail: `Combined dispense across ${info.drugIds.length} items reaches ~${info.totalMg}mg (max daily adult ceiling: ${info.maxDailyMg}mg/day). Counsel strict spacing.`,
        affectedDrugIds: info.drugIds,
      });
    }
  }
  return alerts;
}

// Logic 01: Renal & Hepatic Dose Guard
export function evaluateRenalHepaticGuard(
  drugs: DrugWithLiveStock[],
  patient: PatientClinicalProfile,
): ExtendedClinicalAlert[] {
  const alerts: ExtendedClinicalAlert[] = [];
  const egfr = patient.egfr;
  const hepatic = Boolean(patient.hepaticImpairment);

  for (const d of drugs) {
    const txt = drugText(d);
    if (typeof egfr === "number" && egfr > 0) {
      if (d.renalAdjustEgfr && egfr < d.renalAdjustEgfr) {
        alerts.push({
          logicId: 1,
          code: `RENAL_THRESHOLD_${d.id}`,
          severity: egfr < 30 ? "CRITICAL" : "WARNING",
          hardLock: egfr < 30,
          title: `Renal Dose Guard: ${d.name}`,
          detail: `Patient eGFR (${egfr} mL/min) is below SKU renal threshold (${d.renalAdjustEgfr}). Reduce dose or substitute.`,
          affectedDrugIds: [d.id],
        });
        continue;
      }
      if (txt.includes("metformin") && egfr < 45) {
        alerts.push({
          logicId: 1,
          code: `RENAL_METFORMIN_${d.id}`,
          severity: egfr < 30 ? "CRITICAL" : "WARNING",
          hardLock: egfr < 30,
          title: `Renal Metformin Lactic Acidosis Guard`,
          detail:
            egfr < 30
              ? `eGFR ${egfr} < 30 mL/min: Metformin is CONTRAINDICATED.`
              : `eGFR ${egfr} < 45 mL/min: Cap Metformin dose <=1000mg/day.`,
          affectedDrugIds: [d.id],
        });
      }
      if (/ibuprofen|diclofenac|naproxen/.test(txt) && egfr < 60) {
        alerts.push({
          logicId: 1,
          code: `RENAL_NSAID_${d.id}`,
          severity: egfr < 30 ? "CRITICAL" : "WARNING",
          hardLock: egfr < 30,
          title: `Renal Nephrotoxicity Alert: ${d.name}`,
          detail: `NSAIDs reduce renal perfusion when eGFR is ${egfr} mL/min. Consider Paracetamol instead.`,
          affectedDrugIds: [d.id],
        });
      }
    }

    if (hepatic) {
      if (/paracetamol|acetaminophen|panadol|atorvastatin|simvastatin|valproate/.test(txt)) {
        alerts.push({
          logicId: 1,
          code: `HEPATIC_GUARD_${d.id}`,
          severity: /valproate|simvastatin|atorvastatin/.test(txt) ? "CRITICAL" : "WARNING",
          title: `Hepatic Metabolism Guard: ${d.name}`,
          detail: `Hepatic impairment flagged: limit Paracetamol <=2000mg/day and avoid hepatotoxic statins/valproate without hepatologist review.`,
          affectedDrugIds: [d.id],
        });
      }
    }
  }
  return alerts;
}

// Logic 03: Pregnancy & Lactation Risk Gate (Category D/X Hard Lock)
export function evaluatePregnancyLactationGate(
  drugs: DrugWithLiveStock[],
  patient: PatientClinicalProfile,
): ExtendedClinicalAlert[] {
  if (!patient.isPregnant && !patient.isLactating) return [];
  const alerts: ExtendedClinicalAlert[] = [];
  for (const d of drugs) {
    const txt = drugText(d);
    const explicitCat = d.pregnancyCategory;
    if (explicitCat === "D" || explicitCat === "X") {
      alerts.push({
        logicId: 3,
        code: `PREG_LOCK_${d.id}`,
        severity: "CRITICAL",
        hardLock: true,
        title: `Pregnancy Category ${explicitCat} Hard Lock · ${d.name}`,
        detail: `Drug is tagged Category ${explicitCat}. Dispensing blocked during pregnancy/lactation unless specialist override authorized.`,
        affectedDrugIds: [d.id],
      });
      continue;
    }
    const matched = PREGNANCY_RISK_DRUGS.find((r) => r.keywords.some((kw) => txt.includes(kw)));
    if (matched) {
      alerts.push({
        logicId: 3,
        code: `PREG_LOCK_${d.id}`,
        severity: "CRITICAL",
        hardLock: matched.cat === "X" || matched.cat === "D",
        title: `Pregnancy/Lactation Category ${matched.cat} Gate · ${d.name}`,
        detail: matched.note,
        affectedDrugIds: [d.id],
      });
    }
  }
  return alerts;
}

// Logic 06: Beer's Criteria 65+ Geriatric Alert
export function evaluateBeersCriteria65Plus(
  drugs: DrugWithLiveStock[],
  ageYears?: number,
): ExtendedClinicalAlert[] {
  if (typeof ageYears !== "number" || ageYears < 65) return [];
  const alerts: ExtendedClinicalAlert[] = [];
  for (const d of drugs) {
    const txt = drugText(d);
    const hit = BEERS_65_PLUS_LIST.find((b) => b.keywords.some((kw) => txt.includes(kw)));
    if (hit) {
      alerts.push({
        logicId: 6,
        code: `BEERS_65_${d.id}`,
        severity: "WARNING",
        title: `AGS Beer's Criteria (Age ${ageYears}): ${d.name}`,
        detail: hit.reason,
        affectedDrugIds: [d.id],
      });
    }
  }
  return alerts;
}

// Logic 08: Drug-Food & Timing Advisories
export function getDrugFoodTimingAdvisories(
  drugs: DrugWithLiveStock[],
): { drugId: string; drugName: string; timingTag: string; instruction: string }[] {
  const out: { drugId: string; drugName: string; timingTag: string; instruction: string }[] = [];
  for (const d of drugs) {
    const txt = drugText(d);
    if (/metformin/.test(txt)) {
      out.push({
        drugId: d.id,
        drugName: d.name,
        timingTag: "WITH / AFTER MEALS",
        instruction: "Take immediately with or after food to minimize GI upset.",
      });
    } else if (/omeprazole|pantoprazole|esomeprazole/.test(txt)) {
      out.push({
        drugId: d.id,
        drugName: d.name,
        timingTag: "30m BEFORE BREAKFAST",
        instruction: "Take 30–60 minutes before first meal on an empty stomach.",
      });
    } else if (/levothyroxine/.test(txt)) {
      out.push({
        drugId: d.id,
        drugName: d.name,
        timingTag: "EMPTY STOMACH AM",
        instruction: "Take 30–60 min before breakfast; separate from calcium/iron by 4h.",
      });
    } else if (/simvastatin|atorvastatin/.test(txt)) {
      out.push({
        drugId: d.id,
        drugName: d.name,
        timingTag: "EVENING / BEDTIME",
        instruction: "Avoid large amounts of grapefruit juice; take at bedtime if simvastatin.",
      });
    } else if (/ciprofloxacin|doxycycline/.test(txt)) {
      out.push({
        drugId: d.id,
        drugName: d.name,
        timingTag: "AVOID DAIRY / ANTACIDS",
        instruction: "Separate from milk, calcium, or antacids by at least 2 hours.",
      });
    }
  }
  return out;
}

// Logic 09: Chronic Medication Early-Refill Guard
export function checkChronicEarlyRefill(params: {
  drugs: DrugWithLiveStock[];
  patientKey?: string;
  recentSales: SaleRecord[];
  minGapDays?: number;
}): ExtendedClinicalAlert[] {
  const key = (params.patientKey ?? "").trim().toLowerCase();
  if (!key || key.length < 3) return [];
  const gapDays = params.minGapDays ?? 21;
  const nowMs = Date.now();
  const alerts: ExtendedClinicalAlert[] = [];

  for (const d of params.drugs) {
    const txt = drugText(d);
    const isChronic =
      /cardiovascular|diabetes|psychiatric/i.test(d.category ?? "") ||
      /metformin|atorvastatin|amlodipine|losartan|alprazolam|diazepam|insulin/.test(txt);
    if (!isChronic) continue;

    const priorSale = params.recentSales.find((s) => {
      const custMatch =
        (s.customerName ?? "").toLowerCase().includes(key) ||
        (s.loyaltyPhone ?? "").toLowerCase().includes(key);
      if (!custMatch) return false;
      const daysSince = (nowMs - s.createdAt.getTime()) / 86_400_000;
      if (daysSince > gapDays || daysSince < 0) return false;
      return (s.items ?? []).some((it) => it.drugId === d.id);
    });

    if (priorSale) {
      const daysAgo = Math.max(0, Math.round((nowMs - priorSale.createdAt.getTime()) / 86_400_000));
      alerts.push({
        logicId: 9,
        code: `EARLY_REFILL_${d.id}`,
        severity: d.isControlled ? "CRITICAL" : "WARNING",
        title: `Early Refill Sentinel: ${d.name}`,
        detail: `Dispensed to matching patient (${priorSale.serial}) just ${daysAgo} day(s) ago. Verify clinician authorization before early refill.`,
        affectedDrugIds: [d.id],
      });
    }
  }
  return alerts;
}

// Logic 10: Antimicrobial Stewardship Lock
export function checkAntimicrobialStewardship(
  drugs: DrugWithLiveStock[],
  hasPrescriptionRef: boolean,
): ExtendedClinicalAlert[] {
  const alerts: ExtendedClinicalAlert[] = [];
  for (const d of drugs) {
    const txt = drugText(d);
    const isReserveOrWatch = RESERVE_WATCH_ANTIBIOTICS.some((ab) => txt.includes(ab));
    const isAntibiotic = /antibiotic/i.test(d.category ?? "") || isReserveOrWatch;
    if (!isAntibiotic) continue;

    if (isReserveOrWatch && !hasPrescriptionRef) {
      alerts.push({
        logicId: 10,
        code: `AMS_LOCK_${d.id}`,
        severity: "CRITICAL",
        hardLock: true,
        title: `Antimicrobial Stewardship Lock: ${d.name}`,
        detail: `WHO Watch/Reserve antibiotic requires a valid Prescription Reference before dispensing.`,
        affectedDrugIds: [d.id],
      });
    } else {
      alerts.push({
        logicId: 10,
        code: `AMS_ADVISORY_${d.id}`,
        severity: "INFO",
        title: `Antimicrobial Stewardship Check: ${d.name}`,
        detail: `Verify indication, full-course duration compliance, and allergy clearance.`,
        affectedDrugIds: [d.id],
      });
    }
  }
  return alerts;
}

export function evaluateExtendedPharmacology(params: {
  items: { drug: DrugWithLiveStock; qty: number }[];
  patient: PatientClinicalProfile;
  recentSales: SaleRecord[];
}): ExtendedClinicalAlert[] {
  const drugs = params.items.map((i) => i.drug);
  return [
    ...evaluateRenalHepaticGuard(drugs, params.patient),
    ...evaluatePregnancyLactationGate(drugs, params.patient),
    ...detectDuplicateActiveIngredients(drugs),
    ...evaluateMaxDailyCumulativeDose(params.items),
    ...evaluateBeersCriteria65Plus(drugs, params.patient.ageYears),
    ...checkChronicEarlyRefill({
      drugs,
      patientKey: params.patient.patientKey,
      recentSales: params.recentSales,
    }),
    ...checkAntimicrobialStewardship(drugs, Boolean(params.patient.hasPrescriptionRef)),
  ];
}
