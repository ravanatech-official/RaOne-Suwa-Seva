import type { AiLanguage, DrugWithLiveStock } from "./pharmacy-types";

export interface DeepClinicalAlert {
  skillId: string;
  code: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  hardLock?: boolean;
  title: string;
  detail: string;
  affectedDrugIds: string[];
}

export interface ExtendedPatientConditions {
  conditions?: string[]; // e.g., ["asthma", "ulcer", "hypertension", "glaucoma", "renal"]
  egfr?: number;
  altUPerL?: number;
  hba1cPct?: number;
  inr?: number;
  ageYears?: number;
  alcoholOrSmoking?: boolean;
  herbalSupplements?: string[];
}

function haystack(d: Pick<DrugWithLiveStock, "name" | "genericName" | "category">): string {
  return `${d.name} ${d.genericName ?? ""} ${d.category ?? ""}`.toLowerCase();
}

// Skill 001: Multi-Symptom Triage Copilot (OTC vs Red-Flag Referral)
export function evaluateMultiSymptomTriage(
  symptomQuery: string,
  catalog: DrugWithLiveStock[],
  lang: AiLanguage = "en",
): {
  isRedFlag: boolean;
  triageLevel: "EMERGENCY_REFERRAL" | "PHARMACIST_OTC" | "GENERAL_INFO";
  headline: string;
  guidance: string;
  suggestedOtcDrugs: DrugWithLiveStock[];
} {
  const q = symptomQuery.toLowerCase();
  const redFlagMatch =
    /\b(chest pain|shortness of breath|difficulty breathing|unconscious|seizure|blood in|vomiting blood|black stool|anaphylaxis|swollen tongue|stroke|high fever stiff neck|husma ganna amarui|papuwe ridenawa)\b/i.test(
      q,
    );

  if (redFlagMatch) {
    return {
      isRedFlag: true,
      triageLevel: "EMERGENCY_REFERRAL",
      headline:
        lang === "si"
          ? "හදිසි රෝහල් යොමු කිරීම අවශ්‍යයි (Red-Flag Emergency)"
          : lang === "ta"
            ? "அவசர மருத்துவமனை பரிந்துரை தேவை"
            : "Red-Flag Emergency Symptom Detected — Immediate Hospital Care",
      guidance:
        lang === "si"
          ? "පපුවේ වේදනාව, හුස්ම ගැනීමේ අපහසුව හෝ දරුණු ලක්ෂණ ඇති බැවින් OTC බෙහෙත් නොදී වහාම ළඟම ඇති රෝහලේ ETU වෙත යොමු කරන්න."
          : lang === "ta"
            ? "மார்பு வலி அல்லது மூச்சுத் திணறல் அறிகுறிகளுக்கு OTC மருந்து வழங்காமல் உடனடியாக அருகிலுள்ள மருத்துவமனைக்கு அனுப்பவும்."
            : "Do NOT dispense OTC masking agents. Advise urgent Emergency Room / physician evaluation immediately.",
      suggestedOtcDrugs: [],
    };
  }

  const matchedTerms: string[] = [];
  if (/\b(fever|una|headache|oluva|pain|body ache)\b/i.test(q)) {
    matchedTerms.push("paracetamol", "panadol");
  }
  if (/\b(gastritis|heartburn|acid|bada davilla|reflux|stomach)\b/i.test(q)) {
    matchedTerms.push("omeprazole", "pantoprazole", "antacid");
  }
  if (/\b(allergy|itch|rash|sneeze|cold|runny nose|sema|kassa)\b/i.test(q)) {
    matchedTerms.push("cetirizine", "salbutamol", "loratadine");
  }
  if (/\b(diarrhea|dehydration|vomit|loose motion|ors)\b/i.test(q)) {
    matchedTerms.push("ors", "electrolyte", "oral rehydration");
  }

  const otcSuggestions = catalog
    .filter(
      (d) =>
        d.available > 0 &&
        d.scheduleClass !== "CONTROLLED_S2" &&
        d.scheduleClass !== "NARCOTIC_S3" &&
        matchedTerms.some((term) => haystack(d).includes(term)),
    )
    .slice(0, 4);

  return {
    isRedFlag: false,
    triageLevel: otcSuggestions.length > 0 ? "PHARMACIST_OTC" : "GENERAL_INFO",
    headline:
      lang === "si"
        ? "ඖෂධවේදී මූලික රෝග ලක්ෂණ ඇගයීම (Triage)"
        : lang === "ta"
          ? "மருந்தாளர் அறிகுறி மதிப்பீடு"
          : "Pharmacist OTC Symptom Triage",
    guidance:
      otcSuggestions.length > 0
        ? lang === "si"
          ? `රෝග ලක්ෂණ අනුව සුදුසු තොගයේ ඇති ඖෂධ ${otcSuggestions.length}ක් හඳුනාගත්තා. දින 3කට වඩා රෝග ලක්ෂණ පවතී නම් වෛද්‍ය උපදෙස් ලබාගන්න.`
          : `Matched ${otcSuggestions.length} in-stock OTC candidate(s). Screen allergies & pregnancy before dispensing; refer if symptoms persist >72h.`
        : "Screen patient duration, fever red-flags, and current chronic medications before recommending therapy.",
    suggestedOtcDrugs: otcSuggestions,
  };
}

// Skill 002: Complex Regimen Daily Schedule Builder (spaces conflicting drugs 2h apart)
export interface RegimenSlot {
  timeLabel: string;
  mealRelation: string;
  medicines: { drugName: string; instruction: string }[];
}

export function buildComplexRegimenSchedule(
  drugs: Pick<DrugWithLiveStock, "id" | "name" | "genericName" | "category">[],
  lang: AiLanguage = "en",
): RegimenSlot[] {
  const slots: Record<string, RegimenSlot> = {
    earlyMorning: {
      timeLabel: "06:30 AM",
      mealRelation: lang === "si" ? "හිස් බඩ (කෑමට පැය ½ පෙර)" : lang === "ta" ? "வெறும் வயிற்றில்" : "Empty Stomach (30m before breakfast)",
      medicines: [],
    },
    breakfast: {
      timeLabel: "08:00 AM",
      mealRelation: lang === "si" ? "උදේ ආහාරය සමඟ / පසු" : lang === "ta" ? "காலை உணவுக்குப் பின்" : "With / After Breakfast",
      medicines: [],
    },
    midMorning: {
      timeLabel: "10:30 AM",
      mealRelation: lang === "si" ? "වෙන්ව ගන්න (පැය 2ක පරතරය)" : lang === "ta" ? "2 மணி நேர இடைவெளி" : "2h Spaced Window (Avoid Calcium/Antacid clash)",
      medicines: [],
    },
    lunch: {
      timeLabel: "01:00 PM",
      mealRelation: lang === "si" ? "දහවල් ආහාරයෙන් පසු" : lang === "ta" ? "மதிய உணவுக்குப் பின்" : "After Lunch",
      medicines: [],
    },
    dinner: {
      timeLabel: "07:30 PM",
      mealRelation: lang === "si" ? "රාත්‍රී ආහාරය සමඟ / පසු" : lang === "ta" ? "இரவு உணவுக்குப் பின்" : "With / After Dinner",
      medicines: [],
    },
    bedtime: {
      timeLabel: "10:00 PM",
      mealRelation: lang === "si" ? "නින්දට පෙර" : lang === "ta" ? "படுக்கைக்கு முன்" : "Bedtime",
      medicines: [],
    },
  };

  for (const d of drugs) {
    const t = haystack(d);
    if (/omeprazole|pantoprazole|esomeprazole|levothyroxine/.test(t)) {
      slots.earlyMorning.medicines.push({
        drugName: d.name,
        instruction: "1 dose on empty stomach with plain water",
      });
    } else if (/ciprofloxacin|doxycycline|levofloxacin|iron|ferrous|calcium/.test(t)) {
      slots.midMorning.medicines.push({
        drugName: d.name,
        instruction: "Keep 2h away from dairy, iron, calcium, or antacids",
      });
    } else if (/atorvastatin|simvastatin|rosuvastatin|cetirizine|amitriptyline|montelukast/.test(t)) {
      slots.bedtime.medicines.push({
        drugName: d.name,
        instruction: "1 dose at bedtime",
      });
    } else if (/amoxicillin|azithromycin|paracetamol/.test(t)) {
      slots.breakfast.medicines.push({ drugName: d.name, instruction: "Morning dose after food" });
      if (!/azithromycin/.test(t)) {
        slots.lunch.medicines.push({ drugName: d.name, instruction: "Midday dose after food" });
        slots.dinner.medicines.push({ drugName: d.name, instruction: "Evening dose after food" });
      }
    } else {
      slots.breakfast.medicines.push({ drugName: d.name, instruction: "Morning dose as directed" });
      slots.dinner.medicines.push({ drugName: d.name, instruction: "Night dose as directed" });
    }
  }

  return Object.values(slots).filter((s) => s.medicines.length > 0);
}

// Skills 003, 004, 005, 006, 009, 013, 016, 017: Deep Pharmacology Matrix
export function evaluateDeepClinicalMatrix(
  drugs: DrugWithLiveStock[],
  patient: ExtendedPatientConditions,
): DeepClinicalAlert[] {
  const alerts: DeepClinicalAlert[] = [];
  const condText = (patient.conditions ?? []).join(" ").toLowerCase();

  // Skill 003: Drug-Disease Contraindication Guard
  for (const d of drugs) {
    const t = haystack(d);
    if (condText.includes("asthma") && /\b(propranolol|atenolol|ibuprofen|diclofenac|naproxen|aspirin)\b/.test(t)) {
      alerts.push({
        skillId: "003",
        code: `DISEASE_ASTHMA_${d.id}`,
        severity: /propranolol/.test(t) ? "CRITICAL" : "WARNING",
        hardLock: /propranolol/.test(t),
        title: `Asthma Contraindication Alert: ${d.name}`,
        detail: "Non-selective beta-blockers and NSAIDs may precipitate severe bronchospasm in asthma patients.",
        affectedDrugIds: [d.id],
      });
    }
    if (condText.includes("ulcer") && /\b(ibuprofen|diclofenac|naproxen|aspirin|prednisolone|mefenamic)\b/.test(t)) {
      alerts.push({
        skillId: "003",
        code: `DISEASE_ULCER_${d.id}`,
        severity: "CRITICAL",
        title: `Peptic Ulcer Bleeding Alert: ${d.name}`,
        detail: "NSAIDs or corticosteroids sharply increase gastric perforation and upper GI bleeding risk.",
        affectedDrugIds: [d.id],
      });
    }
    if (condText.includes("hypertension") && /\b(pseudoephedrine|phenylephrine|ibuprofen|diclofenac)\b/.test(t)) {
      alerts.push({
        skillId: "003",
        code: `DISEASE_HTN_${d.id}`,
        severity: "WARNING",
        title: `Hypertension Pressor Warning: ${d.name}`,
        detail: "Oral decongestants and chronic NSAIDs elevate blood pressure and blunt antihypertensives.",
        affectedDrugIds: [d.id],
      });
    }
  }

  // Skill 004: Narrow Therapeutic Index (NTI) Watchdog
  for (const d of drugs) {
    if (/\b(warfarin|digoxin|lithium|phenytoin|carbamazepine|theophylline|levothyroxine)\b/.test(haystack(d))) {
      alerts.push({
        skillId: "004",
        code: `NTI_WATCH_${d.id}`,
        severity: "WARNING",
        title: `Narrow Therapeutic Index (NTI) Watchdog: ${d.name}`,
        detail: "Small dose or brand switches can cause toxicity or treatment failure. Keep identical brand/strength and verify lab levels.",
        affectedDrugIds: [d.id],
      });
    }
  }

  // Skill 005: QT-Prolongation Stacking Radar
  const qtDrugs = drugs.filter((d) =>
    /\b(azithromycin|ciprofloxacin|levofloxacin|ondansetron|domperidone|amiodarone|haloperidol|amitriptyline|erythromycin|clarithromycin)\b/.test(
      haystack(d),
    ),
  );
  if (qtDrugs.length >= 2) {
    alerts.push({
      skillId: "005",
      code: "QT_STACKING_ALERT",
      severity: "CRITICAL",
      title: `QT-Prolongation Stacking Risk (${qtDrugs.length} drugs)`,
      detail: `${qtDrugs.map((d) => d.name).join(" + ")} cumulatively prolong QTc interval, risking Torsades de Pointes arrhythmia.`,
      affectedDrugIds: qtDrugs.map((d) => d.id),
    });
  }

  // Skill 006: Serotonin Syndrome Radar
  const serotonergic = drugs.filter((d) =>
    /\b(tramadol|fluoxetine|sertraline|escitalopram|amitriptyline|ondansetron|linezolid|trazodone|metoclopramide)\b/.test(
      haystack(d),
    ),
  );
  if (serotonergic.length >= 2) {
    alerts.push({
      skillId: "006",
      code: "SEROTONIN_RADAR",
      severity: "CRITICAL",
      title: `Serotonin Syndrome Risk (${serotonergic.length} agents)`,
      detail: `Combining ${serotonergic.map((d) => d.name).join(" + ")} elevates serotonin toxicity risk (agitation, clonus, hyperthermia).`,
      affectedDrugIds: serotonergic.map((d) => d.id),
    });
  }

  // Skill 009: Lab-Value Dose Adjuster (HbA1c / ALT / INR)
  if (typeof patient.inr === "number" && patient.inr >= 3.5) {
    const coagDrugs = drugs.filter((d) => /\b(warfarin|aspirin|clopidogrel|ibuprofen)\b/.test(haystack(d)));
    if (coagDrugs.length > 0) {
      alerts.push({
        skillId: "009",
        code: "LAB_INR_SUPRATHERAPEUTIC",
        severity: "CRITICAL",
        hardLock: true,
        title: `Supratherapeutic INR (${patient.inr}) Bleeding Hold`,
        detail: "INR >= 3.5 detected: hold/verify anticoagulants and antiplatelets with prescribing clinician immediately.",
        affectedDrugIds: coagDrugs.map((d) => d.id),
      });
    }
  }
  if (typeof patient.altUPerL === "number" && patient.altUPerL > 120) {
    const hepatics = drugs.filter((d) => /\b(atorvastatin|simvastatin|rosuvastatin|paracetamol|valproate)\b/.test(haystack(d)));
    if (hepatics.length > 0) {
      alerts.push({
        skillId: "009",
        code: "LAB_ALT_ELEVATED",
        severity: "WARNING",
        title: `Elevated Liver Enzyme ALT (${patient.altUPerL} U/L)`,
        detail: "Hold hepatically cleared statins/high-dose paracetamol until physician clearance.",
        affectedDrugIds: hepatics.map((d) => d.id),
      });
    }
  }

  // Skill 013: Geriatric Anticholinergic Burden (ACB) Scorer
  if ((patient.ageYears ?? 0) >= 65) {
    const acbScore = computeAnticholinergicBurdenScore(drugs);
    if (acbScore.totalScore >= 3) {
      alerts.push({
        skillId: "013",
        code: "GERIATRIC_ACB_HIGH",
        severity: "WARNING",
        title: `High Anticholinergic Burden (ACB Score: ${acbScore.totalScore})`,
        detail: `High confusion & fall risk in adults >=65 from: ${acbScore.contributors.join(", ")}.`,
        affectedDrugIds: drugs.map((d) => d.id),
      });
    }
  }

  // Skills 016 & 017: Herbal Supplement & Alcohol/Smoking Conflicts
  if (patient.alcoholOrSmoking) {
    const alcoholSensitive = drugs.filter((d) =>
      /\b(metronidazole|tinidazole|diazepam|alprazolam|tramadol|paracetamol|glibenclamide|metformin)\b/.test(
        haystack(d),
      ),
    );
    if (alcoholSensitive.length > 0) {
      alerts.push({
        skillId: "017",
        code: "ALCOHOL_CONFLICT",
        severity: "WARNING",
        title: `Alcohol / Smoking Conflict Warning`,
        detail: `${alcoholSensitive.map((d) => d.name).join(", ")} interacts adversely with alcohol (disulfiram reaction, CNS sedation, or hepatotoxicity).`,
        affectedDrugIds: alcoholSensitive.map((d) => d.id),
      });
    }
  }

  const herbs = (patient.herbalSupplements ?? []).join(" ").toLowerCase();
  if (herbs && /\b(garlic|ginkgo|ginseng|turmeric|st john|evening primrose)\b/.test(herbs)) {
    const risky = drugs.filter((d) => /\b(warfarin|clopidogrel|aspirin|sertraline|fluoxetine)\b/.test(haystack(d)));
    if (risky.length > 0) {
      alerts.push({
        skillId: "016",
        code: "HERBAL_INTERACTION",
        severity: "WARNING",
        title: "Herbal / Ayruvedic Supplement Interaction",
        detail: "Garlic/Ginkgo/Turmeric/St John's Wort can potentiate bleeding with antiplatelets or alter SSRI metabolism.",
        affectedDrugIds: risky.map((d) => d.id),
      });
    }
  }

  return alerts;
}

// Skill 013 helper
export function computeAnticholinergicBurdenScore(
  drugs: Pick<DrugWithLiveStock, "name" | "genericName" | "category">[],
): { totalScore: number; contributors: string[] } {
  let totalScore = 0;
  const contributors: string[] = [];
  for (const d of drugs) {
    const t = haystack(d);
    if (/\b(amitriptyline|chlorpheniramine|diphenhydramine|promethazine|hydroxyzine|oxybutynin|hyoscine)\b/.test(t)) {
      totalScore += 3;
      contributors.push(`${d.name} (+3)`);
    } else if (/\b(carbamazepine|cetirizine|loratadine|loperamide|ranitidine)\b/.test(t)) {
      totalScore += 1;
      contributors.push(`${d.name} (+1)`);
    }
  }
  return { totalScore, contributors };
}

// Skills 007 & 012: Syrup / Powder Reconstitution & Pediatric Spoon Translator
export function computeReconstitutionAndSpoonDose(params: {
  doseMg: number;
  mgPer5Ml: number;
  bottleVolumeMl?: number;
}): { mlPerDose: number; householdSpoonLabel: string; syringeNote: string; discardAfterDays: number } {
  const mlPerDose = Number(((params.doseMg / Math.max(1, params.mgPer5Ml)) * 5).toFixed(1));
  const tsp = (mlPerDose / 5).toFixed(2).replace(/\.00$/, "");
  return {
    mlPerDose,
    householdSpoonLabel: `${mlPerDose} ml (${tsp} standard 5ml measure/teaspoon)`,
    syringeNote: `Draw exactly ${mlPerDose} ml using a calibrated oral syringe — avoid kitchen spoons.`,
    discardAfterDays: params.bottleVolumeMl && params.bottleVolumeMl <= 100 ? 7 : 10,
  };
}

// Skills 008 & 015: Inhaler, Insulin & Post-Vaccine Coaching Scripts
export function getDeviceCoachingScript(
  topic: "MDI_INHALER" | "INSULIN_PEN" | "POST_VACCINE",
  lang: AiLanguage = "en",
): string {
  if (topic === "MDI_INHALER") {
    if (lang === "si") {
      return "MDI Inhaler උපදෙස්: 1) හොඳින් සොලවන්න. 2) සම්පූර්ණයෙන් හුස්ම පිට කරන්න. 3) මුඛය තුළ තබා සෙමින් ගැඹුරට හුස්ම ගන්නා අතරතුර 1 වරක් press කරන්න. 4) තත්පර 10ක් හුස්ම අල්ලාගෙන සිටින්න. Steroid inhaler එකක් නම් පසුව වතුරෙන් කට සෝදන්න.";
    }
    if (lang === "ta") {
      return "MDI இன்ஹேலர் வழிமுறை: நன்கு குலுக்கி, முழுமையாக மூச்சு வெளியேற்றி, மெதுவாக உள்ளிழுக்கும் போது அழுத்தி 10 வினாடிகள் மூச்சைப் பிடிக்கவும். ஸ்டீராய்டு இன்ஹேலர் எனில் பின் வாய் கொப்பளிக்கவும்.";
    }
    return "MDI Inhaler Technique: Shake well -> Exhale fully away from mouthpiece -> Press canister once while inhaling slowly and deeply -> Hold breath for 10 seconds. If steroid inhaler, rinse mouth with water after.";
  }
  if (topic === "INSULIN_PEN") {
    if (lang === "si") {
      return "Insulin Pen උපදෙස්: භාවිතයට පෙර 2-unit air-shot test කරන්න. උදරයේ හෝ කලවයේ සමට 90° කෝණයෙන් විද තත්පර 10ක් ගණන් කර ඉවතට ගන්න. විවෘත නොකළ pen 2°C–8°C ශීතකරණයේ තබන්න.";
    }
    return "Insulin Pen Technique: Prime 2 units before injection -> Pinch clean skin at abdomen/thigh -> Inject at 90 degrees -> Hold plunger down and count 10 seconds before removing needle -> Refrigerate unopened pens (2°C–8°C).";
  }
  if (lang === "si") {
    return "එන්නත් ලබාගත් පසු උපදෙස්: විනාඩි 15-20ක් නිරීක්ෂණයේ රැඳී සිටින්න. එන්නත් කළ ස්ථානය පිරිමදින්න එපා. සුළු උණ හෝ වේදනාවට නියමිත Paracetamol මාත්‍රාව ගන්න.";
  }
  return "Post-Vaccine Care: Observe for 15–20 minutes post-injection. Do not rub injection site; apply cool compress if sore. Mild fever or soreness within 24–48h is common.";
}

// Skill 019: Missed-Dose Recovery Guide
export function getMissedDoseGuidance(drugName: string, lang: AiLanguage = "en"): string {
  const lower = drugName.toLowerCase();
  if (/insulin|glargine|novorapid/.test(lower)) {
    return lang === "si"
      ? `${drugName}: මඟහැරුණු මාත්‍රාව සඳහා කිසිවිටෙකත් දෙගුණයක් විදින්න එපා. Blood sugar පරීක්ෂා කර වෛද්‍ය උපදෙස් ලබාගන්න.`
      : `${drugName}: Never double an insulin dose. Check blood glucose and follow sick-day protocol or contact prescriber.`;
  }
  return lang === "si"
    ? `${drugName}: මතක් වූ වහාම ගන්න. නමුත් ඊළඟ මාත්‍රාවට ආසන්න නම් මඟහැරුණු එක අතහැර සාමාන්‍ය වේලාවට ගන්න (දෙගුණයක් ගන්න එපා).`
    : `${drugName}: Take as soon as remembered unless close to the next scheduled dose — skip the missed dose and never double up.`;
}

// Skill 189: Essential Emergency Medicine Reserve Guard
export function evaluateEssentialEmergencyReserves(
  drugs: DrugWithLiveStock[],
): { drugId: string; drugName: string; available: number; recommendedFloor: number; alert: boolean }[] {
  const vitalKeywords = ["adrenaline", "epinephrine", "hydrocortisone", "salbutamol", "dextrose", "ors", "paracetamol", "insulin"];
  return drugs
    .filter((d) => vitalKeywords.some((k) => haystack(d).includes(k)))
    .map((d) => {
      const floor = Math.max(5, d.reorderLevel || 10);
      return {
        drugId: d.id,
        drugName: d.name,
        available: d.available,
        recommendedFloor: floor,
        alert: d.available < floor,
      };
    });
}

// Skill 190: External-Use Red Warning Tagger
export function isExternalUseMedicine(drug: Pick<DrugWithLiveStock, "form" | "name" | "category">): boolean {
  return (
    /cream|ointment|drops|gel|lotion|wash|spray|suppository|pessary/i.test(`${drug.form} ${drug.name} ${drug.category ?? ""}`) &&
    !/eye drop.*oral/i.test(drug.name)
  );
}

// Skill 196: Compounding Formula & Beyond-Use Date (BUD) USP <795> Calculator
export function computeCompoundingBeyondUse(params: {
  formulationType: "AQUEOUS_ORAL_NO_PRESERVATIVE" | "AQUEOUS_TOPICAL" | "NON_AQUEOUS";
  preparedDate?: Date;
}): { budDays: number; budIso: string; storageNote: string } {
  const start = params.preparedDate ?? new Date();
  const budDays =
    params.formulationType === "AQUEOUS_ORAL_NO_PRESERVATIVE"
      ? 14
      : params.formulationType === "AQUEOUS_TOPICAL"
        ? 30
        : 180;
  const budDate = new Date(start.getTime() + budDays * 86_400_000);
  return {
    budDays,
    budIso: budDate.toISOString().slice(0, 10),
    storageNote:
      params.formulationType === "AQUEOUS_ORAL_NO_PRESERVATIVE"
        ? "Refrigerate 2°C–8°C; shake well before dispensing."
        : "Store tightly closed at controlled room temperature away from light.",
  };
}
