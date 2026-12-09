import { logger } from '../config/logger.js';
import { NEED_CODES, type NeedCode } from '../lib/domain.js';
import { chat, parseJsonObject } from './llm.js';

/**
 * LLM layer. It classifies, flags and summarises. It never allocates teams or
 * shelters: those decisions stay with coordinators and the optimizer.
 */

export interface Classification {
  needCode: NeedCode;
  urgency: number; // 1..5
  peopleCount: number | null;
  summary: string;
  source: 'LLM' | 'RULES';
}

// ---------------------------------------------------------------------------
// Rule-based fallback classifier
// ---------------------------------------------------------------------------
const NEED_KEYWORDS: Array<[NeedCode, RegExp]> = [
  ['FIRE', /\b(fire|smoke|burning|aag)\b/i],
  ['MEDICAL', /\b(injur\w*|bleed\w*|unconscious|faint\w*|heart|chest pain|insulin|diabet\w*|pregnan\w*|labou?r|delivery|breath\w*|medicine|dialysis|fracture|snake ?bite|fever|doctor|medic\w*|oxygen)\b/i],
  ['TRAPPED', /\b(trapped|stuck|stranded|roof|terrace|cannot get out|can't get out|can not get out|locked in|collapsed on|under debris|fas(e|a) (hue|hain))\b/i],
  ['FOOD_WATER', /\b(food|hungry|starv\w*|drinking water|thirsty|ration|milk|khana|paani nahi)\b/i],
  ['SHELTER', /\b(shelter|nowhere to (go|stay)|house collapsed|home destroyed|homeless|roof blown)\b/i],
  ['RESCUE', /\b(flood\w*|water (is )?(rising|entering)|drown\w*|boat|evacuat\w*|landslide|mudslide|help|bachao|madad|sahaya)\b/i],
];

const CRITICAL = /\b(drown\w*|unconscious|not breathing|bleeding heavily|labou?r|heart attack|neck[- ]deep|chest[- ]deep|swept away|child missing|collapsed on)\b/i;
const SERIOUS = /\b(trapped|injur\w*|elderly|old (man|woman|people)|infant|baby|child(ren)?|pregnan\w*|disabled|wheelchair|insulin|water (is )?rising|rising fast|bed ?ridden)\b/i;

function countPeople(text: string): number | null {
  const m = text.match(/\b(\d{1,3})\s*(people|persons|members|of us|family members|adults|children|kids)\b/i);
  if (m?.[1]) return Number.parseInt(m[1], 10);
  const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const w = text.match(/\b(two|three|four|five|six|seven|eight|nine|ten)\s+(people|persons|members|of us)\b/i);
  return w?.[1] ? (words[w[1].toLowerCase()] ?? null) : null;
}

export function classifyWithRules(message: string, hintNeed?: string | null): Classification {
  const text = message ?? '';
  let needCode: NeedCode = (NEED_CODES as readonly string[]).includes(hintNeed ?? '') ? (hintNeed as NeedCode) : 'RESCUE';
  for (const [code, re] of NEED_KEYWORDS) {
    if (re.test(text)) {
      needCode = code;
      break;
    }
  }
  let urgency = 3;
  if (CRITICAL.test(text)) urgency = 5;
  else if (SERIOUS.test(text)) urgency = 4;
  else if (needCode === 'FOOD_WATER' || needCode === 'SHELTER') urgency = 2;
  if (needCode === 'MEDICAL' || needCode === 'FIRE') urgency = Math.max(urgency, 4);

  const summary = text.trim() ? text.trim().replace(/\s+/g, ' ').slice(0, 140) : `${needCode.replace('_', ' ').toLowerCase()} request`;
  return { needCode, urgency, peopleCount: countPeople(text), summary, source: 'RULES' };
}

// ---------------------------------------------------------------------------
// LLM classifier
// ---------------------------------------------------------------------------
const CLASSIFY_SYSTEM = `You triage disaster SOS messages for Indian emergency coordinators.
Messages may be in English, Hindi, Kannada, Malayalam, Tamil or a mix, possibly transliterated.
Return ONLY a JSON object with keys:
  "need_code": one of ${NEED_CODES.join(', ')}
  "urgency": integer 1-5 (5 = life-threatening now: drowning, unconscious, heavy bleeding, labour, trapped with water rising; 4 = serious: trapped, injured, vulnerable people at risk; 3 = needs rescue soon; 2 = supplies or shelter; 1 = information)
  "people_count": integer or null
  "summary": one short English sentence (max 20 words) for a coordinator
Do not invent facts that are not in the message.`;

export async function classifySos(message: string | null, hintNeed?: string | null): Promise<Classification> {
  const fallback = classifyWithRules(message ?? '', hintNeed);
  if (!message || message.trim().length < 3) return fallback;

  const raw = await chat({
    system: CLASSIFY_SYSTEM,
    user: `SOS message: """${message.slice(0, 1500)}"""${hintNeed ? `\nNeed selected in the app: ${hintNeed}` : ''}`,
    json: true,
    maxTokens: 250,
  });
  const parsed = parseJsonObject<{ need_code?: string; urgency?: number; people_count?: number | null; summary?: string }>(raw);
  if (!parsed) return fallback;

  const need = String(parsed.need_code ?? '').toUpperCase();
  const urgency = Math.round(Number(parsed.urgency));
  return {
    needCode: (NEED_CODES as readonly string[]).includes(need) ? (need as NeedCode) : fallback.needCode,
    urgency: Number.isFinite(urgency) ? Math.min(5, Math.max(1, urgency)) : fallback.urgency,
    peopleCount:
      typeof parsed.people_count === 'number' && Number.isFinite(parsed.people_count) ? parsed.people_count : fallback.peopleCount,
    summary: typeof parsed.summary === 'string' && parsed.summary.trim() ? parsed.summary.trim().slice(0, 200) : fallback.summary,
    source: 'LLM',
  };
}

// ---------------------------------------------------------------------------
// Semantic duplicate detection (flag only; never auto-merges)
// ---------------------------------------------------------------------------
function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2),
  );
}

export function jaccard(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  return inter / (ta.size + tb.size - inter);
}

export interface DuplicateCandidate {
  id: string;
  message: string | null;
  distanceM: number | null;
  minutesApart: number;
}

export async function findSemanticDuplicate(
  message: string,
  candidates: DuplicateCandidate[],
): Promise<{ id: string; reason: string; source: 'LLM' | 'RULES' } | null> {
  const withText = candidates.filter((c) => c.message && c.message.trim().length > 3);
  if (!message.trim() || withText.length === 0) return null;

  const listing = withText
    .slice(0, 8)
    .map(
      (c, i) =>
        `${i + 1}. id=${c.id} | ${c.distanceM == null ? 'distance unknown' : `${Math.round(c.distanceM)} m away`} | ${Math.round(c.minutesApart)} min apart | "${(c.message ?? '').slice(0, 300)}"`,
    )
    .join('\n');

  const raw = await chat({
    system:
      'You compare disaster SOS reports. Decide whether the NEW report most likely describes the same emergency (same people/place/event) as one of the EXISTING reports. Return ONLY JSON: {"duplicate_of": "<id or null>", "reason": "<short reason>"}. Be conservative: only flag when the details clearly match.',
    user: `NEW: "${message.slice(0, 600)}"\nEXISTING:\n${listing}`,
    json: true,
    maxTokens: 150,
  });
  const parsed = parseJsonObject<{ duplicate_of?: string | null; reason?: string }>(raw);
  if (parsed) {
    const id = parsed.duplicate_of ?? null;
    if (id && withText.some((c) => c.id === id)) {
      return { id, reason: parsed.reason?.slice(0, 200) || 'Same emergency described', source: 'LLM' };
    }
    if (raw) return null; // LLM answered "no duplicate"
  }

  // Rule fallback: strong text overlap.
  let best: { id: string; score: number } | null = null;
  for (const c of withText) {
    const score = jaccard(message, c.message ?? '');
    if (!best || score > best.score) best = { id: c.id, score };
  }
  if (best && best.score >= 0.5) {
    return { id: best.id, reason: `Very similar wording (${Math.round(best.score * 100)}% overlap)`, source: 'RULES' };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Situation summary and plan explanation
// ---------------------------------------------------------------------------
export async function writeSituationSummary(facts: Record<string, unknown>, fallback: string): Promise<{ text: string; source: 'LLM' | 'RULES' }> {
  const raw = await chat({
    system:
      'You write short situation reports for disaster coordinators in India. Use plain language, 4-6 bullet points starting with "- ", most urgent first. Use only the numbers given. No speculation, no recommendations about which team to send.',
    user: `Current facts (JSON):\n${JSON.stringify(facts).slice(0, 6000)}`,
    maxTokens: 400,
    temperature: 0.2,
  });
  if (raw && raw.trim()) return { text: raw.trim(), source: 'LLM' };
  return { text: fallback, source: 'RULES' };
}

export async function explainPlan(plan: Record<string, unknown>, fallback: string): Promise<{ text: string; source: 'LLM' | 'RULES' }> {
  const raw = await chat({
    system:
      'You explain a shelter-allocation and resource plan produced by an optimisation solver to a disaster coordinator who must approve it. Plain language, 3-6 short bullet points starting with "- ". Mention why vulnerable people go where they go (medics, cold storage, road access) and the key supply quantities. Do not change the plan.',
    user: JSON.stringify(plan).slice(0, 6000),
    maxTokens: 400,
    temperature: 0.2,
  });
  if (raw && raw.trim()) return { text: raw.trim(), source: 'LLM' };
  return { text: fallback, source: 'RULES' };
}

export function logTriageError(err: unknown, context: string): void {
  logger.warn({ err: err instanceof Error ? err.message : String(err), context }, 'Triage step failed');
}
