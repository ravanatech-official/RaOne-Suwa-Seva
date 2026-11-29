import type { DrugRecord } from "./pharmacy-types";

export type InteractionSeverity = "CRITICAL" | "HIGH" | "MODERATE";

export interface ClinicalAlert {
  id: string;
  severity: InteractionSeverity;
  kind: "INTERACTION" | "ALLERGY" | "DUPLICATE";
  title: string;
  detail: string;
  drugsInvolved: string[];
}

interface InteractionRule {
  id: string;
  severity: InteractionSeverity;
  groupA: string[];
  groupB: string[];
  title: string;
  detail: string;
}

const INTERACTION_RULES: InteractionRule[] = [
  {
    id: "nsaid-anticoagulant",
    severity: "CRITICAL",
    groupA: ["warfarin", "apixaban", "rivaroxaban", "clopidogrel", "heparin"],
    groupB: ["ibuprofen", "diclofenac", "naproxen", "aspirin", "meloxicam", "mefenamic", "celecoxib"],
    title: "Severe GI Bleeding Risk (Anticoagulant + NSAID)",
    detail:
      "Concurrent administration markedly increases major gastrointestinal and systemic hemorrhage risk.",
  },
  {
    id: "benzo-opioid",
    severity: "CRITICAL",
    groupA: ["diazepam", "alprazolam", "lorazepam", "clonazepam", "midazolam"],
    groupB: ["tramadol", "morphine", "codeine", "oxycodone", "fentanyl", "pethidine"],
    title: "CNS & Respiratory Depression (Benzodiazepine + Opioid)",
    detail:
      "Boxed clinical risk of profound sedation, respiratory suppression, and overdose.",
  },
  {
    id: "macrolide-statin",
    severity: "HIGH",
    groupA: ["azithromycin", "erythromycin", "clarithromycin"],
    groupB: ["atorvastatin", "simvastatin", "rosuvastatin", "lovastatin"],
    title: "Statin Toxicity / Myopathy Risk (Macrolide + Statin)",
    detail:
      "CYP3A4 inhibition can elevate statin plasma levels; monitor for muscle pain or advise temporary hold.",
  },
  {
    id: "ace-potassium",
    severity: "HIGH",
    groupA: ["enalapril", "lisinopril", "ramipril", "captopril", "losartan", "valsartan"],
    groupB: ["spironolactone", "potassium", "eplerenone"],
    title: "Hyperkalemia Risk (ACEi/ARB + K+ Sparing)",
    detail:
      "Additive serum potassium retention can trigger cardiac conduction abnormalities.",
  },
  {
    id: "ppi-clopidogrel",
    severity: "HIGH",
    groupA: ["omeprazole", "esomeprazole"],
    groupB: ["clopidogrel"],
    title: "Reduced Antiplatelet Efficacy (Omeprazole + Clopidogrel)",
    detail:
      "CYP2C19 inhibition reduces active clopidogrel conversion; consider pantoprazole alternative.",
  },
  {
    id: "nitrate-pde5",
    severity: "CRITICAL",
    groupA: ["nitroglycerin", "isosorbide", "glyceryl trinitrate"],
    groupB: ["sildenafil", "tadalafil", "vardenafil"],
    title: "Severe Hypotension Contraindication (Nitrate + PDE5i)",
    detail:
      "Life-threatening synergistic vasodilation and refractory hypotension.",
  },
  {
    id: "fluoroquinolone-nsaid",
    severity: "MODERATE",
    groupA: ["ciprofloxacin", "levofloxacin", "ofloxacin"],
    groupB: ["ibuprofen", "diclofenac", "naproxen", "mefenamic"],
    title: "Lowered Seizure Threshold (Fluoroquinolone + NSAID)",
    detail:
      "Co-administration may increase CNS excitation risk in predisposed patients.",
  },
];

export const COMMON_ALLERGY_TAGS = [
  "Penicillin",
  "Sulfa",
  "NSAIDs / Aspirin",
  "Macrolides",
  "Statins",
] as const;

const ALLERGY_MAP: Record<string, string[]> = {
  penicillin: ["amoxicillin", "ampicillin", "co-amoxiclav", "cloxacillin", "penicillin", "flucloxacillin"],
  sulfa: ["sulfamethoxazole", "cotrimoxazole", "sulfasalazine", "furosemide", "celecoxib"],
  nsaid: ["ibuprofen", "diclofenac", "naproxen", "aspirin", "meloxicam", "mefenamic", "ketorolac"],
  aspirin: ["aspirin", "ibuprofen", "diclofenac", "naproxen"],
  macrolide: ["azithromycin", "erythromycin", "clarithromycin"],
  statin: ["atorvastatin", "simvastatin", "rosuvastatin"],
};

function matchesKeywords(drug: DrugRecord, keywords: string[]): boolean {
  const haystack = `${drug.name} ${drug.genericName ?? ""} ${drug.category ?? ""}`.toLowerCase();
  return keywords.some((kw) => haystack.includes(kw));
}

export function evaluateClinicalSafety(
  drugsInCart: DrugRecord[],
  patientAllergies: string[],
): ClinicalAlert[] {
  const alerts: ClinicalAlert[] = [];

  // 1. Drug-to-Drug Interactions
  for (const rule of INTERACTION_RULES) {
    const matchedA = drugsInCart.filter((d) => matchesKeywords(d, rule.groupA));
    const matchedB = drugsInCart.filter((d) => matchesKeywords(d, rule.groupB));
    if (matchedA.length > 0 && matchedB.length > 0) {
      const names = Array.from(new Set([...matchedA, ...matchedB].map((d) => d.name)));
      if (names.length >= 2 || matchedA.some((a) => !matchedB.includes(a))) {
        alerts.push({
          id: `ddi-${rule.id}`,
          severity: rule.severity,
          kind: "INTERACTION",
          title: rule.title,
          detail: rule.detail,
          drugsInvolved: names,
        });
      }
    }
  }

  // 2. Duplicate Generic Ingredient Check (e.g., two Paracetamol brands)
  const byGeneric = new Map<string, DrugRecord[]>();
  for (const d of drugsInCart) {
    const g = (d.genericName || "").trim().toLowerCase();
    if (!g) continue;
    const baseIngredient = g.split(/\s+/)[0];
    if (baseIngredient.length < 4) continue;
    byGeneric.set(baseIngredient, [...(byGeneric.get(baseIngredient) ?? []), d]);
  }
  for (const [ingredient, list] of byGeneric.entries()) {
    if (list.length > 1) {
      alerts.push({
        id: `dup-${ingredient}`,
        severity: "MODERATE",
        kind: "DUPLICATE",
        title: `Duplicate Active Ingredient (${ingredient})`,
        detail:
          "Multiple items share the same active pharmaceutical ingredient; verify cumulative daily dosage.",
        drugsInvolved: list.map((d) => d.name),
      });
    }
  }

  // 3. Patient Allergy Cross-Sensitivity
  const cleanAllergies = patientAllergies
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);

  for (const allergy of cleanAllergies) {
    const matchedDrugSet = new Set<string>();
    const expandedKeywords: string[] = [allergy];
    for (const [key, terms] of Object.entries(ALLERGY_MAP)) {
      if (allergy.includes(key)) {
        expandedKeywords.push(...terms);
      }
    }
    for (const d of drugsInCart) {
      if (matchesKeywords(d, expandedKeywords)) {
        matchedDrugSet.add(d.name);
      }
    }
    if (matchedDrugSet.size > 0) {
      alerts.push({
        id: `allergy-${allergy}`,
        severity: "CRITICAL",
        kind: "ALLERGY",
        title: `Allergy Alert: "${allergy.toUpperCase()}"`,
        detail:
          "One or more items in the cart match or cross-react with the recorded patient allergy.",
        drugsInvolved: [...matchedDrugSet],
      });
    }
  }

  const weight = { CRITICAL: 3, HIGH: 2, MODERATE: 1 };
  return alerts.sort((a, b) => weight[b.severity] - weight[a.severity]);
}

export interface ParsedBarcode {
  raw: string;
  barcode: string;
  batchNo?: string;
  expiryDateIso?: string;
  isGs1: boolean;
}

/**
 * Parses standard EAN/UPC linear barcodes as well as GS1-128 / GS1 DataMatrix
 * pharmaceutical strings such as:
 * - (01)08901001000012(17)271231(10)LOT2026A
 * - 01089010010000121727123110LOT2026A
 */
export function parseBarcodeOrGs1(rawInput: string): ParsedBarcode {
  const raw = rawInput.trim().replace(/[\r\n]/g, "");
  if (!raw) {
    return { raw: "", barcode: "", isGs1: false };
  }

  // Human-readable GS1 AI format: (01)...(17)YYMMDD(10)BATCH
  if (raw.includes("(01)")) {
    const gtin = /\(01\)(\d{8,14})/.exec(raw)?.[1] ?? "";
    const expRaw = /\(17\)(\d{6})/.exec(raw)?.[1];
    const batch = /\(10\)([A-Za-z0-9._\-/]{1,32})/.exec(raw)?.[1];
    return {
      raw,
      barcode: gtin.replace(/^0+/, "").length >= 8 ? gtin : gtin || raw,
      batchNo: batch,
      expiryDateIso: expRaw ? gs1DateToIso(expRaw) : undefined,
      isGs1: true,
    };
  }

  // Compact GS1 element string with optional GS separator (\u001d)
  const compactMatch = /^01(\d{14})(?:17(\d{6}))?(?:\u001d?10([A-Za-z0-9._\-/]{1,32}))?/.exec(
    raw,
  );
  if (compactMatch) {
    return {
      raw,
      barcode: compactMatch[1],
      expiryDateIso: compactMatch[2] ? gs1DateToIso(compactMatch[2]) : undefined,
      batchNo: compactMatch[3],
      isGs1: true,
    };
  }

  return { raw, barcode: raw, isGs1: false };
}

function gs1DateToIso(yymmdd: string): string | undefined {
  if (!/^\d{6}$/.test(yymmdd)) return undefined;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  let dd = Number(yymmdd.slice(4, 6));
  const year = 2000 + yy;
  if (mm < 1 || mm > 12) return undefined;
  // GS1 uses dd="00" for last day of month
  if (dd === 0) {
    dd = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  }
  if (dd < 1 || dd > 31) return undefined;
  const mmStr = String(mm).padStart(2, "0");
  const ddStr = String(dd).padStart(2, "0");
  return `${year}-${mmStr}-${ddStr}`;
}
