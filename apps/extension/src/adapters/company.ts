import {
  companyFromDescription,
  companyMentionedIn,
  extractCleanedElementText,
  isUnreliableCompanyName,
} from "./utils";

export type CompanyLevel = "job" | "site";

export interface CompanyCandidate {
  value: string;
  source: string;
  level: CompanyLevel;
  score: number;
}

const JOB_FIELD_LABELS = [
  "associated brand",
  "hiring organization",
  "hiring company",
  "legal employer",
  "company name",
  "organization",
  "organisation",
  "employer",
  "company",
  "brand",
];

const SKIP_FIELD_VALUES = new Set([
  "yes",
  "no",
  "n/a",
  "na",
  "none",
  "remote",
  "hybrid",
  "onsite",
  "on-site",
  "full time",
  "full-time",
  "part time",
  "part-time",
  "professional",
]);

const SITE_SCORES: Record<string, number> = {
  json_ld: 50,
  adp_brand: 48,
  site_adapter: 46,
  page_brand: 40,
  logo: 36,
  page_data: 34,
  og_site_name: 30,
  page_title: 25,
  hostname: 10,
};

function normalizeLabel(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase().replace(/[:\-–—]+$/, "");
}

function looksLikeSentence(value: string): boolean {
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned.includes("?") || (cleaned.split(/\s+/).length > 6 && !/\b(?:Inc\.?|LLC|Ltd\.?|Corp\.?|Corporation|Company|Co\.?)$/i.test(cleaned));
}

function looksLikeRejectedFieldValue(value: string): boolean {
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length > 80 || looksLikeSentence(cleaned)) return true;
  if (SKIP_FIELD_VALUES.has(cleaned.toLowerCase())) return true;
  if (/^\d+([./-]\d+)*$/.test(cleaned)) return true;
  if (/^(https?:\/\/|www\.)/i.test(cleaned)) return true;
  if (/\b(engineer|developer|manager|director|analyst)\b/i.test(cleaned) && cleaned.split(" ").length > 3) {
    return true;
  }
  return false;
}

function reliableValue(value: string, url?: URL): string {
  const cleaned = value.replace(/\s+/g, " ").trim().replace(/^[,:.\-–—]+|[,:.\-–—]+$/g, "");
  if (!cleaned || looksLikeRejectedFieldValue(cleaned) || isUnreliableCompanyName(cleaned, url)) return "";
  return cleaned;
}

function matchFieldLabel(text: string): { label: string; remainder: string } | null {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  for (const label of JOB_FIELD_LABELS) {
    if (lower === label) return { label, remainder: "" };
    if (lower.startsWith(`${label}:`) || lower.startsWith(`${label} -`) || lower.startsWith(`${label} –`)) {
      return { label, remainder: cleaned.slice(label.length).replace(/^[:\-–—]\s*/, "").trim() };
    }
    if (lower.startsWith(`${label} `) && cleaned.length <= label.length + 72) {
      return { label, remainder: cleaned.slice(label.length).trim() };
    }
  }
  return null;
}

function addCandidate(
  bucket: CompanyCandidate[],
  value: string,
  source: string,
  level: CompanyLevel,
  score: number,
  url?: URL
): void {
  const cleaned = reliableValue(value, url);
  if (!cleaned) return;
  const existing = bucket.find(
    (item) => item.value.toLowerCase() === cleaned.toLowerCase() && item.source === source
  );
  if (existing) {
    existing.score = Math.max(existing.score, score);
    return;
  }
  bucket.push({ value: cleaned, source, level, score });
}

function collectFromLabeledPairs(pairs: Array<[string, string]>, url?: URL): CompanyCandidate[] {
  const found: CompanyCandidate[] = [];
  for (const [rawLabel, rawValue] of pairs) {
    const matched = matchFieldLabel(rawLabel);
    if (!matched || matched.remainder) continue;
    const score = matched.label === "brand" ? 82 : 100;
    addCandidate(found, rawValue, `label:${matched.label}`, "job", score, url);
  }
  return found;
}

export function collectLabeledCompanyCandidates(doc: Document, url?: URL): CompanyCandidate[] {
  const pairs: Array<[string, string]> = [];

  for (const dt of Array.from(doc.querySelectorAll("dt"))) {
    const dd = dt.nextElementSibling;
    if (dd && dd.tagName.toLowerCase() === "dd") {
      pairs.push([dt.textContent || "", dd.textContent || ""]);
    }
  }

  for (const row of Array.from(doc.querySelectorAll("tr"))) {
    const cells = Array.from(row.querySelectorAll("th, td"));
    if (cells.length >= 2) {
      pairs.push([cells[0].textContent || "", cells[1].textContent || ""]);
    }
  }

  for (const el of Array.from(doc.querySelectorAll("label, dt, th, span, div, li, p"))) {
    const text = (el.textContent || "").replace(/\s+/g, " ").trim();
    if (!text || text.length > 90) continue;
    const matched = matchFieldLabel(text);
    if (!matched) continue;
    if (matched.remainder) {
      pairs.push([matched.label, matched.remainder]);
      continue;
    }
    const sibling = el.nextElementSibling;
    if (sibling) pairs.push([text, sibling.textContent || ""]);
  }

  const lines = extractCleanedElementText(doc.body)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  for (let i = 0; i < lines.length; i += 1) {
    const matched = matchFieldLabel(lines[i]);
    if (!matched) continue;
    if (matched.remainder) {
      pairs.push([matched.label, matched.remainder]);
    } else if (lines[i + 1]) {
      pairs.push([matched.label, lines[i + 1]]);
    }
  }

  return collectFromLabeledPairs(pairs, url);
}

export function collectLabeledCompanyCandidatesFromText(text: string, url?: URL): CompanyCandidate[] {
  const pairs: Array<[string, string]> = [];
  const lines = (text || "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  for (let i = 0; i < lines.length; i += 1) {
    const matched = matchFieldLabel(lines[i]);
    if (!matched) continue;
    if (matched.remainder) pairs.push([matched.label, matched.remainder]);
    else if (lines[i + 1]) pairs.push([matched.label, lines[i + 1]]);
  }
  return collectFromLabeledPairs(pairs, url);
}

export function collectDescriptionCompanyCandidates(text: string, url?: URL): CompanyCandidate[] {
  const found: CompanyCandidate[] = [];
  addCandidate(found, companyFromDescription(text), "description", "job", 90, url);

  const lines = (text || "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 12);

  for (const line of lines) {
    const atMatch = line.match(/^at\s+(.{2,50}?)(?:[,.]|\s+(?:we(?:['’]re)?|our|the|you)\b)/i);
    if (atMatch) addCandidate(found, atMatch[1], "description_opening", "job", 92, url);

    const joinMatch = line.match(/^(?:why\s+join|join|work\s+at)\s+(.{2,60}?)\??$/i);
    if (joinMatch) addCandidate(found, joinMatch[1], "description_join", "job", 88, url);
  }

  return found.filter((candidate) => {
    if (candidate.source === "description") return true;
    const mentions = (text.match(new RegExp(`\\b${candidate.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi")) || [])
      .length;
    return mentions >= 2 || companyMentionedIn(candidate.value, text);
  });
}

export function collectSiteCompanyCandidates(
  entries: Array<{ value?: string | null; source: string }>,
  url?: URL
): CompanyCandidate[] {
  const found: CompanyCandidate[] = [];
  for (const entry of entries) {
    addCandidate(found, entry.value || "", entry.source, "site", SITE_SCORES[entry.source] || 20, url);
  }
  return found;
}

function sameCompany(left: string, right: string): boolean {
  const a = left.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const b = right.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

function bestCandidate(candidates: CompanyCandidate[]): CompanyCandidate | null {
  if (!candidates.length) return null;
  return [...candidates].sort((left, right) => right.score - left.score || right.value.length - left.value.length)[0];
}

export function uniqueJobLevelCompanies(candidates: CompanyCandidate[]): string[] {
  const names: string[] = [];
  for (const candidate of candidates.filter((item) => item.level === "job")) {
    if (!names.some((name) => sameCompany(name, candidate.value))) names.push(candidate.value);
  }
  return names;
}

export function companySignalsUnclear(current: string, candidates: CompanyCandidate[], description: string): boolean {
  if (!current || current === "Unknown Company" || isUnreliableCompanyName(current)) return true;
  const jobNames = uniqueJobLevelCompanies(candidates);
  if (jobNames.length >= 2) {
    const mentioned = jobNames.filter((name) => companyMentionedIn(name, description));
    if (mentioned.length >= 2) return true;
  }
  return false;
}

export function resolveCollectedCompany(
  current: string,
  candidates: CompanyCandidate[],
  description: string,
  url?: URL
): string {
  const jobCandidates = candidates.filter((item) => item.level === "job" && reliableValue(item.value, url));
  const labeled = jobCandidates.filter((item) => item.source.startsWith("label:"));
  const described = jobCandidates.filter((item) => !item.source.startsWith("label:"));

  const labeledWinner = bestCandidate(
    labeled.filter((item) => companyMentionedIn(item.value, description) || item.score >= 100)
  );
  const descriptionWinner = bestCandidate(described);
  const jobWinner = labeledWinner || descriptionWinner;

  if (jobWinner) {
    if (!current || current === "Unknown Company" || isUnreliableCompanyName(current, url)) {
      return jobWinner.value;
    }
    if (sameCompany(current, jobWinner.value)) {
      return current.length >= jobWinner.value.length ? current : jobWinner.value;
    }
    if (labeledWinner && companyMentionedIn(labeledWinner.value, description)) {
      return labeledWinner.value;
    }
    if (companyMentionedIn(jobWinner.value, description)) {
      return jobWinner.value;
    }
  }

  return current || jobWinner?.value || "Unknown Company";
}
