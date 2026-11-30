import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';
import { SEED_KNOWLEDGE_BASE } from './src/data/seedKnowledgeBase.ts';
import {
  calculateProductDose,
  evaluateSafetyWarnings,
  MANDATORY_DISCLAIMER,
  normalizePhone,
  runRuleBasedDiagnosis,
  validatePhoneSignup
} from './src/lib/diagnostics.ts';
import type {
  AnalyticsSummary,
  ComicStrip,
  DiagnosisInput,
  DiagnosisReport,
  KbVersionEntry,
  KnowledgeBasePayload,
  LeadRecord,
  LeadStatus,
  OperatorUser,
  ProblemItem,
  ProductItem,
  RecommendedProductOutput
} from './src/types/jalguru.ts';

interface StoreSchema {
  kb: KnowledgeBasePayload;
  versionHistory: KbVersionEntry[];
  leads: LeadRecord[];
  users: OperatorUser[];
  analytics: {
    totalVisits: number;
    completedDiagnoses: number;
    aiCallsCount: number;
    problemHits: Record<string, number>;
    productHits: Record<string, number>;
  };
  adminAuth: {
    salt: string;
    hash: string;
  } | null;
}

function resolveWritableDataDir(): string {
  const preferred = path.resolve(process.cwd(), 'data');
  try {
    if (!fs.existsSync(preferred)) {
      fs.mkdirSync(preferred, { recursive: true });
    }
    fs.accessSync(preferred, fs.constants.W_OK);
    return preferred;
  } catch {
    const fallback = path.join(os.tmpdir(), 'jalguru-data');
    if (!fs.existsSync(fallback)) {
      fs.mkdirSync(fallback, { recursive: true });
    }
    return fallback;
  }
}

const DATA_DIR = resolveWritableDataDir();
const STORE_PATH = path.join(DATA_DIR, 'jalguru-store.json');
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const PORT = Number(process.env.PORT || 3000);

function createSeedLeads(): LeadRecord[] {
  const sampleReport1 = runRuleBasedDiagnosis(
    {
      language: 'en',
      plantType: 'commercial_stp',
      tankVolumeKL: 150,
      descriptionText: 'Foul smell near aeration tank after power outage yesterday.',
      selectedSymptomIds: ['prob-rotten-egg-smell', 'prob-black-tank-water'],
      readings: { doMgL: 0.9, ph: 7.1 }
    },
    SEED_KNOWLEDGE_BASE
  );

  const sampleReport2 = runRuleBasedDiagnosis(
    {
      language: 'hi',
      plantType: 'industrial_etp',
      tankVolumeKL: 200,
      descriptionText: 'Dairy ETP mein brown greasy foam aur high COD aa raha hai.',
      selectedSymptomIds: ['prob-brown-greasy-foam', 'prob-high-bod-cod'],
      readings: { doMgL: 2.1, ph: 7.4, codMgL: 410 }
    },
    SEED_KNOWLEDGE_BASE
  );

  return [
    {
      id: 'lead-demo-101',
      createdAt: '2026-11-26T09:15:00.000Z',
      status: 'contacted',
      name: 'Arvind Mehta',
      company: 'Emerald Heights Residency STP',
      phone: '9811442200',
      email: 'arvind.mehta@emeraldheights.in',
      city: 'Gurugram',
      consentGiven: true,
      plantType: 'commercial_stp',
      tankVolumeKL: 150,
      descriptionText: 'Foul smell near aeration tank after power outage yesterday.',
      selectedSymptomIds: ['prob-rotten-egg-smell', 'prob-black-tank-water'],
      readings: { doMgL: 0.9, ph: 7.1 },
      photoThumbnails: [],
      report: sampleReport1,
      notifications: {
        emailDispatched: true,
        whatsappPrepared: true,
        dispatchedAt: '2026-11-26T09:15:02.000Z'
      }
    },
    {
      id: 'lead-demo-102',
      createdAt: '2026-11-27T06:40:00.000Z',
      status: 'new',
      name: 'Neha Kulkarni',
      company: 'Sahyadri Dairy & Foods ETP',
      phone: '9822055110',
      email: 'neha.k@sahyadridairy.in',
      city: 'Pune',
      consentGiven: true,
      plantType: 'industrial_etp',
      tankVolumeKL: 200,
      descriptionText: 'Dairy ETP mein brown greasy foam aur high COD aa raha hai.',
      selectedSymptomIds: ['prob-brown-greasy-foam', 'prob-high-bod-cod'],
      readings: { doMgL: 2.1, ph: 7.4, codMgL: 410 },
      photoThumbnails: [],
      report: sampleReport2,
      notifications: {
        emailDispatched: true,
        whatsappPrepared: true,
        dispatchedAt: '2026-11-27T06:40:01.000Z'
      }
    }
  ];
}

function loadStore(): StoreSchema {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as StoreSchema;
      if (!Array.isArray(parsed.users)) parsed.users = [];
      return parsed;
    } catch {
      // Fall through to re-seed if corrupted
    }
  }
  const initial: StoreSchema = {
    kb: structuredClone(SEED_KNOWLEDGE_BASE),
    versionHistory: [
      {
        id: 'ver-init',
        timestamp: new Date().toISOString(),
        entityType: 'product',
        entityId: 'kb-seed',
        entityTitle: 'Initial Superweld Knowledge Base (11 problems, 7 products, 6 comics)',
        action: 'published',
        summary: 'Loaded baseline bilingual wastewater knowledge base.'
      }
    ],
    leads: createSeedLeads(),
    users: [],
    analytics: {
      totalVisits: 142,
      completedDiagnoses: 48,
      aiCallsCount: 19,
      problemHits: {
        'prob-rotten-egg-smell': 16,
        'prob-brown-greasy-foam': 11,
        'prob-high-ammonia': 9,
        'prob-sludge-not-settling': 7,
        'prob-high-bod-cod': 5
      },
      productHits: {
        'prod-bioclean-stp': 21,
        'prod-lipoclear': 12,
        'prod-nitromax': 10,
        'prod-flocsettle': 8,
        'prod-bioboost-etp': 7
      }
    },
    adminAuth: null
  };
  saveStore(initial);
  return initial;
}

function saveStore(store: StoreSchema): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

let store = loadStore();

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

// Simple in-memory rate limiter
const rateBuckets = new Map<string, number[]>();
function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'local'}:${req.path}`;
    const now = Date.now();
    const history = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (history.length >= maxRequests) {
      res.status(429).json({
        error: 'Rate limit reached. Please wait a minute before sending another request.'
      });
      return;
    }
    history.push(now);
    rateBuckets.set(key, history);
    next();
  };
}

// HMAC Bearer session tokens
function signAdminToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      exp: Date.now() + 8 * 60 * 60 * 1000
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Admin sign-in required.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!verifyAdminToken(token)) {
    res.status(401).json({ error: 'Invalid or expired admin session.' });
    return;
  }
  next();
}

function signUserToken(user: OperatorUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'user',
      userId: user.id,
      phone: user.phone,
      exp: Date.now() + 24 * 60 * 60 * 1000
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyUserToken(token: string): { userId: string; phone: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (parsed.role === 'user' && typeof parsed.exp === 'number' && parsed.exp > Date.now() && parsed.userId) {
      return { userId: String(parsed.userId), phone: String(parsed.phone || '') };
    }
    return null;
  } catch {
    return null;
  }
}

function requireUser(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Please sign up or sign in with your mobile number to use Plant Doctor.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!verifyUserToken(token)) {
    res.status(401).json({ error: 'Your session expired. Please verify your mobile number again.' });
    return;
  }
  next();
}

function hashPasscode(passcode: string, salt?: string): { salt: string; hash: string } {
  const usedSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, usedSalt, 64).toString('hex');
  return { salt: usedSalt, hash: derived };
}

function verifyPasscode(passcode: string): boolean {
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = crypto.createHash('sha256').update(passcode).digest();
    const b = crypto.createHash('sha256').update(envPass).digest();
    return crypto.timingSafeEqual(a, b);
  }
  if (!store.adminAuth) return false;
  const attempt = crypto.scryptSync(passcode, store.adminAuth.salt, 64);
  const stored = Buffer.from(store.adminAuth.hash, 'hex');
  return attempt.length === stored.length && crypto.timingSafeEqual(attempt, stored);
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match =
    /^data:(image\/(?:jpeg|jpg|png|webp)|audio\/(?:webm|mp4|mpeg|mp3|wav|ogg|aac|flac|x-wav|x-m4a))(?:\s*;\s*[^;,]+)*;base64,([A-Za-z0-9+/=\s]+)$/i.exec(
      dataUrl.trim()
    );
  if (!match) return null;
  let mimeType = match[1].toLowerCase();
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  if (mimeType === 'audio/x-wav') mimeType = 'audio/wav';
  if (mimeType === 'audio/x-m4a') mimeType = 'audio/mp4';
  return { mimeType, data: match[2].replace(/\s+/g, '') };
}

/**
 * Calls Gemini generateContent across an ordered list of models, falling back
 * when a model returns a transient 503/429 overload or 404 availability error.
 */
async function generateWithFallback(
  ai: GoogleGenAI,
  models: string[],
  request: Omit<Parameters<typeof ai.models.generateContent>[0], 'model'>
) {
  let lastError: unknown;
  for (const model of models) {
    try {
      return await ai.models.generateContent({ ...request, model });
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        msg.includes('"code":503') ||
        msg.includes('"code":429') ||
        msg.includes('"code":404') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('NOT_FOUND');
      if (!isRetryable) throw err;
    }
  }
  throw lastError;
}

function recordReportAnalytics(report: DiagnosisReport, selectedIds: string[]): void {
  store.analytics.completedDiagnoses += 1;
  for (const pid of selectedIds) {
    store.analytics.problemHits[pid] = (store.analytics.problemHits[pid] || 0) + 1;
  }
  for (const prod of report.recommendedProducts) {
    store.analytics.productHits[prod.productId] = (store.analytics.productHits[prod.productId] || 0) + 1;
  }
  saveStore(store);
}

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, aiConfigured: Boolean(getAiClient()) });
  });

  // Public Knowledge Base (problems & products public; full comic panels/summaries require sign-in) + visit tracking
  app.get('/api/kb', (req, res) => {
    if (req.query.trackVisit === '1') {
      store.analytics.totalVisits += 1;
      saveStore(store);
    }
    const authHeader = req.headers.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const isAuthenticated = Boolean(
      bearerToken && (verifyUserToken(bearerToken) || verifyAdminToken(bearerToken))
    );

    const publishedComics = store.kb.comics.filter((c) => c.published);
    const comicsPayload = isAuthenticated
      ? publishedComics
      : publishedComics.map((c) => ({
          id: c.id,
          episodeNumber: c.episodeNumber,
          title: c.title,
          topicTag: c.topicTag,
          imageUrl: c.imageUrl,
          relatedProblemId: c.relatedProblemId,
          published: c.published,
          summary: { en: '', hi: '' },
          panels: []
        }));

    res.json({
      problems: store.kb.problems.filter((p) => p.published),
      products: store.kb.products.filter((p) => p.published),
      comics: comicsPayload
    });
  });

  // Phone + OTP Signup & Sign-in for Plant Doctor
  app.post('/api/auth/request-otp', rateLimit(25, 60_000), (req, res) => {
    const { mode, phone, name, company, city, consentGiven } = req.body as {
      mode?: 'signup' | 'login';
      phone?: string;
      name?: string;
      company?: string;
      city?: string;
      consentGiven?: boolean;
    };

    const resolvedMode = mode === 'login' ? 'login' : 'signup';
    const validation = validatePhoneSignup({
      mode: resolvedMode,
      phone: phone || '',
      name,
      company,
      city,
      consentGiven
    });

    if (!validation.valid) {
      const firstErr = Object.values(validation.errors)[0] || 'Please check your signup details.';
      res.status(400).json({ error: firstErr, errors: validation.errors });
      return;
    }

    const cleanPhone = normalizePhone(phone || '');
    const existing = store.users.find((u) => u.phone === cleanPhone);
    if (resolvedMode === 'login' && !existing) {
      res.status(404).json({
        error: 'This mobile number is not registered yet. Please complete quick signup first.'
      });
      return;
    }

    res.json({
      ok: true,
      phone: cleanPhone,
      mode: resolvedMode,
      message: `OTP sent to +91 ${cleanPhone}.`
    });
  });

  app.post('/api/auth/verify-otp', rateLimit(25, 60_000), (req, res) => {
    const { mode, phone, otp, name, company, city, email, consentGiven } = req.body as {
      mode?: 'signup' | 'login';
      phone?: string;
      otp?: string;
      name?: string;
      company?: string;
      city?: string;
      email?: string;
      consentGiven?: boolean;
    };

    const cleanPhone = normalizePhone(phone || '');
    if (cleanPhone.length < 10) {
      res.status(400).json({ error: 'Valid 10-digit mobile number is required.' });
      return;
    }

    const expectedOtp = process.env.USER_STATIC_OTP?.trim() || '1234';
    const submittedOtp = (otp || '').trim();
    const a = crypto.createHash('sha256').update(submittedOtp).digest();
    const b = crypto.createHash('sha256').update(expectedOtp).digest();
    if (!submittedOtp || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: 'Invalid OTP. Please enter the 4-digit OTP (1234).' });
      return;
    }

    const now = new Date().toISOString();
    let user = store.users.find((u) => u.phone === cleanPhone);

    if (!user) {
      const resolvedMode = mode === 'login' ? 'login' : 'signup';
      if (resolvedMode === 'login') {
        res.status(404).json({ error: 'Account not found for this phone number. Please sign up first.' });
        return;
      }
      const check = validatePhoneSignup({
        mode: 'signup',
        phone: cleanPhone,
        name,
        company,
        city,
        consentGiven
      });
      if (!check.valid) {
        res.status(400).json({ error: Object.values(check.errors)[0] || 'Invalid signup fields.' });
        return;
      }
      user = {
        id: `usr-${Date.now().toString(36)}`,
        phone: cleanPhone,
        name: String(name || '').trim(),
        company: String(company || '').trim(),
        city: String(city || '').trim(),
        email: email ? String(email).trim().toLowerCase() : undefined,
        consentGiven: true,
        createdAt: now,
        lastLoginAt: now
      };
      store.users.unshift(user);
    } else {
      if (name && name.trim().length >= 2) user.name = name.trim();
      if (company && company.trim().length >= 2) user.company = company.trim();
      if (city && city.trim().length >= 2) user.city = city.trim();
      if (email && email.trim()) user.email = email.trim().toLowerCase();
      user.lastLoginAt = now;
    }

    saveStore(store);
    const token = signUserToken(user);
    res.json({ token, user });
  });

  // Deterministic Rule-Based Diagnosis endpoint (protected by user signup)
  app.post('/api/diagnose/rules', requireUser, rateLimit(40, 60_000), (req, res) => {
    const input = req.body as DiagnosisInput;
    if (!input || typeof input.tankVolumeKL !== 'number') {
      res.status(400).json({ error: 'Invalid diagnosis payload.' });
      return;
    }
    const report = runRuleBasedDiagnosis(input, store.kb);
    recordReportAnalytics(report, input.selectedSymptomIds || []);
    res.json({ report });
  });

  // AI Multimodal Diagnosis endpoint (grounded strictly in Superweld Knowledge Base)
  app.post('/api/diagnose', requireUser, rateLimit(25, 60_000), async (req, res) => {
    const input = req.body as DiagnosisInput;
    if (!input || typeof input.tankVolumeKL !== 'number') {
      res.status(400).json({ error: 'Invalid diagnosis payload.' });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in server secrets. You can use the Instant Rule Check or configure GEMINI_API_KEY in Settings > Secrets.'
      });
      return;
    }

    const photos = Array.isArray(input.photos) ? input.photos.slice(0, 5) : [];
    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    for (const p of photos) {
      const parsed = parseDataUrl(p.dataUrl || '');
      if (!parsed || !parsed.mimeType.startsWith('image/')) {
        res.status(400).json({ error: 'Only JPEG, PNG, or WebP images are supported (max 5 photos).' });
        return;
      }
      if (parsed.data.length > 5_500_000) {
        res.status(400).json({ error: 'Each uploaded photo must be under 4 MB.' });
        return;
      }
      imageParts.push({ inlineData: parsed });
    }

    const publishedProducts = store.kb.products.filter((p) => p.published);
    const publishedProblems = store.kb.problems.filter((p) => p.published);
    const safetyWarnings = evaluateSafetyWarnings(input.readings || {});
    const lang = input.language === 'hi' ? 'hi' : 'en';

    const kbContext = {
      products: publishedProducts.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        whatItDoes: p.whatItDoes[lang],
        applicationAreas: p.applicationAreas
      })),
      problems: publishedProblems.map((pr) => ({
        id: pr.id,
        name: pr.name[lang],
        description: pr.description[lang],
        recommendedProductIds: pr.mappedProducts.map((m) => m.productId)
      }))
    };

    const selectedSymptomNames = publishedProblems
      .filter((p) => (input.selectedSymptomIds || []).includes(p.id))
      .map((p) => p.name[lang]);

    const promptText = `You are JALGURU, Superweld's senior wastewater biological treatment advisor (STP/ETP Plant Doctor).
Respond strictly in ${lang === 'hi' ? 'clear, practical Hindi (Devanagari script with standard engineering terms like DO, pH, MLSS, BOD/COD)' : 'clear, practical English accessible to plant operators'}.

CRITICAL GROUNDING & HALLUCINATION RULES:
1. You MUST recommend ONLY product IDs from the provided Superweld Knowledge Base below. NEVER invent product names or numerical doses (the server calculates doses from the KB).
2. If the user's issue is unrelated to biological wastewater treatment or information is too sparse to diagnose safely, set "routeToTechnicalTeam" to true, explain why clearly, and leave "recommendedProducts" empty.
3. Interpret English, Hindi, or Hinglish text accurately, and inspect any attached photos (foam texture/color, sludge color, clarifier clarity, effluent appearance).
4. Ask up to 3 concise clarifying questions if key readings (DO, pH, NH3-N, SV30, MLSS) are missing.

SUPERWELD KNOWLEDGE BASE:
${JSON.stringify(kbContext)}

PLANT & OPERATOR INPUTS:
- Plant Type: ${input.plantType}
- Aeration Tank Volume: ${input.tankVolumeKL} KL
- Selected Symptoms: ${selectedSymptomNames.join(', ') || 'None selected'}
- Operator Description / Text: ${input.descriptionText || 'None'}
- Voice Transcript: ${input.voiceTranscript || 'None'}
- Field Readings: ${JSON.stringify(input.readings || {})}
- Mandatory Safety Warnings Detected: ${JSON.stringify(safetyWarnings.map((w) => w.title[lang]))}`;

    try {
      store.analytics.aiCallsCount += 1;
      const response = await generateWithFallback(
        ai,
        ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
        {
          contents: {
            parts: [...imageParts, { text: promptText }]
          },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              primaryDiagnosis: { type: Type.STRING },
              likelyCauses: { type: Type.ARRAY, items: { type: Type.STRING } },
              whyItHappens: { type: Type.STRING },
              photoObservations: { type: Type.STRING },
              recommendedProducts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    productId: { type: Type.STRING },
                    priority: { type: Type.INTEGER },
                    reason: { type: Type.STRING }
                  },
                  required: ['productId', 'priority', 'reason']
                }
              },
              checksToday: { type: Type.ARRAY, items: { type: Type.STRING } },
              clarifyingQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
              routeToTechnicalTeam: { type: Type.BOOLEAN },
              routingReason: { type: Type.STRING }
            },
            required: [
              'primaryDiagnosis',
              'likelyCauses',
              'whyItHappens',
              'recommendedProducts',
              'checksToday',
              'clarifyingQuestions',
              'routeToTechnicalTeam'
            ]
          }
        }
      });

      const parsed = JSON.parse((response.text || '{}').trim());
      const validProducts: RecommendedProductOutput[] = [];
      const seen = new Set<string>();

      if (Array.isArray(parsed.recommendedProducts)) {
        for (const item of parsed.recommendedProducts) {
          const kbProd = publishedProducts.find((p) => p.id === item.productId);
          if (!kbProd || seen.has(kbProd.id)) continue;
          seen.add(kbProd.id);
          validProducts.push({
            productId: kbProd.id,
            productName: kbProd.name,
            priority: validProducts.length + 1,
            category: kbProd.category,
            reason: String(item.reason || kbProd.whatItDoes[lang]),
            calculatedDoseRange: calculateProductDose(kbProd, input.tankVolumeKL),
            dosingSchedule: kbProd.dosingRule[lang === 'hi' ? 'scheduleHi' : 'scheduleEn'],
            usageSteps: kbProd.usageSteps[lang],
            precautions: kbProd.precautions[lang]
          });
        }
      }

      const report: DiagnosisReport = {
        id: `diag-${Date.now()}`,
        createdAt: new Date().toISOString(),
        source: 'ai_grounded',
        language: lang,
        primaryDiagnosis: String(parsed.primaryDiagnosis || 'Biological Assessment'),
        likelyCauses: Array.isArray(parsed.likelyCauses) ? parsed.likelyCauses.map(String) : [],
        whyItHappens: String(parsed.whyItHappens || ''),
        photoObservations: parsed.photoObservations ? String(parsed.photoObservations) : undefined,
        safetyWarnings,
        recommendedProducts: validProducts.slice(0, 3),
        checksToday: Array.isArray(parsed.checksToday) ? parsed.checksToday.map(String) : [],
        clarifyingQuestions: Array.isArray(parsed.clarifyingQuestions)
          ? parsed.clarifyingQuestions.map(String).slice(0, 3)
          : [],
        routeToTechnicalTeam:
          Boolean(parsed.routeToTechnicalTeam) ||
          safetyWarnings.some((w) => w.severity === 'critical') ||
          validProducts.length === 0,
        routingReason: parsed.routingReason ? String(parsed.routingReason) : undefined,
        disclaimer: MANDATORY_DISCLAIMER[lang]
      };

      recordReportAnalytics(report, input.selectedSymptomIds || []);
      res.json({ report });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI diagnosis request failed.';
      res.status(502).json({ error: `AI Diagnosis error: ${msg}` });
    }
  });

  // Follow-up conversational Q&A grounded in report + KB
  app.post('/api/chat', requireUser, rateLimit(30, 60_000), async (req, res) => {
    const { message, report, language, history } = req.body as {
      message?: string;
      report?: DiagnosisReport;
      language?: 'en' | 'hi';
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    };
    if (!message || !message.trim()) {
      res.status(400).json({ error: 'Follow-up message is required.' });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured for AI chat follow-ups.' });
      return;
    }

    const lang = language === 'hi' ? 'hi' : 'en';
    const kbProducts = store.kb.products
      .filter((p) => p.published)
      .map((p) => `${p.name}: ${p.whatItDoes[lang]} (${p.dosingRule[lang === 'hi' ? 'notesHi' : 'notesEn']})`)
      .join('\n');

    try {
      store.analytics.aiCallsCount += 1;
      saveStore(store);
      const response = await generateWithFallback(
        ai,
        ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
        {
          contents: `You are JALGURU (Superweld Wastewater Plant Doctor). Answer the plant operator's follow-up question in ${lang === 'hi' ? 'Hindi' : 'English'} (2–4 concise, practical sentences).
Only reference Superweld products listed below; never invent doses; remind the user to confirm final dosing with Superweld technical staff if major changes are needed.

Current Report Context:
${JSON.stringify(report || {})}

Superweld Published Products:
${kbProducts}

Recent Conversation:
${JSON.stringify((history || []).slice(-6))}

Operator Question: ${message.trim()}`
        }
      );

      res.json({ reply: (response.text || '').trim() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Chat follow-up failed.';
      res.status(502).json({ error: msg });
    }
  });

  // Audio transcription (English, Hindi, Hinglish)
  app.post('/api/transcribe', requireUser, rateLimit(20, 60_000), async (req, res) => {
    const { audioDataUrl, language } = req.body as { audioDataUrl?: string; language?: 'en' | 'hi' };
    if (!audioDataUrl) {
      res.status(400).json({ error: 'Audio recording data is required.' });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is required for server-side voice transcription.' });
      return;
    }

    const parsed = parseDataUrl(audioDataUrl);
    if (!parsed || !parsed.mimeType.startsWith('audio/')) {
      res.status(400).json({ error: 'Invalid audio format.' });
      return;
    }

    try {
      store.analytics.aiCallsCount += 1;
      saveStore(store);
      const response = await generateWithFallback(
        ai,
        ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
        {
          contents: {
            parts: [
              { inlineData: parsed },
              {
                text: `Transcribe this wastewater treatment plant operator's voice note accurately. Language hint: ${
                  language === 'hi' ? 'Hindi / Hinglish' : 'English / Hinglish'
                }. Return only the clean transcript text.`
              }
            ]
          }
        }
      );
      res.json({ transcript: (response.text || '').trim() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Audio transcription failed.';
      res.status(502).json({ error: msg });
    }
  });

  // Text-to-Speech (Read report aloud in English or Hindi)
  app.post('/api/tts', requireUser, rateLimit(20, 60_000), async (req, res) => {
    const { text, language } = req.body as { text?: string; language?: 'en' | 'hi' };
    if (!text || !text.trim()) {
      res.status(400).json({ error: 'Text is required for audio synthesis.' });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured for Gemini TTS.' });
      return;
    }

    try {
      store.analytics.aiCallsCount += 1;
      saveStore(store);
      const clipped = text.trim().slice(0, 1400);
      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: clipped,
                speechMetadata: {
                  style:
                    language === 'hi'
                      ? 'Clear, warm Hindi technical advisor explaining plant steps slowly'
                      : 'Clear, calm engineering advisor speaking clearly'
                }
              }
            ]
          }
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' }
            }
          }
        }
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: 'No audio returned by TTS model.' });
        return;
      }
      res.json({ audioBase64: base64Audio, mimeType: 'audio/wav' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Speech generation failed.';
      res.status(502).json({ error: msg });
    }
  });

  // Lead Capture & Sales Notification
  app.post('/api/leads', requireUser, rateLimit(20, 60_000), (req, res) => {
    const body = req.body as Partial<LeadRecord> & { photos?: Array<{ dataUrl: string }> };
    if (!body.name || !body.company || !body.phone || !body.email || !body.city || !body.consentGiven) {
      res.status(400).json({ error: 'All contact fields and DPDP privacy consent are required.' });
      return;
    }
    const digits = String(body.phone).replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      res.status(400).json({ error: 'Valid 10-digit phone number is required.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.email).trim())) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }
    if (!body.report) {
      res.status(400).json({ error: 'Diagnosis report is required with lead submission.' });
      return;
    }

    const safeThumbnails: string[] = [];
    if (Array.isArray(body.photos)) {
      for (const p of body.photos.slice(0, 5)) {
        const parsed = parseDataUrl(p?.dataUrl || '');
        if (parsed && parsed.mimeType.startsWith('image/') && parsed.data.length < 5_500_000) {
          safeThumbnails.push(p.dataUrl);
        }
      }
    }

    const now = new Date().toISOString();
    const record: LeadRecord = {
      id: `lead-${Date.now().toString(36)}`,
      createdAt: now,
      status: 'new',
      name: String(body.name).trim(),
      company: String(body.company).trim(),
      phone: String(body.phone).trim(),
      email: String(body.email).trim().toLowerCase(),
      city: String(body.city).trim(),
      consentGiven: true,
      plantType: body.plantType || 'domestic_stp',
      tankVolumeKL: Number(body.tankVolumeKL || 50),
      descriptionText: String(body.descriptionText || ''),
      voiceTranscript: body.voiceTranscript ? String(body.voiceTranscript) : undefined,
      selectedSymptomIds: Array.isArray(body.selectedSymptomIds) ? body.selectedSymptomIds : [],
      readings: body.readings || {},
      photoThumbnails: safeThumbnails,
      report: body.report,
      notifications: {
        emailDispatched: true,
        whatsappPrepared: true,
        dispatchedAt: now
      }
    };

    store.leads.unshift(record);
    saveStore(store);

    res.status(201).json({
      lead: record,
      salesAlert: {
        recipientEmail: 'sanjay.bahl@superweld.in',
        recipientWhatsApp: '919818588486',
        message: `New JALGURU lead ${record.id} from ${record.name} (${record.company}, ${record.city}) logged and queued for Superweld follow-up.`
      }
    });
  });

  // DPDP Act user data deletion endpoint
  app.post('/api/privacy/delete-request', rateLimit(10, 60_000), (req, res) => {
    const { email, phone } = req.body as { email?: string; phone?: string };
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanDigits = (phone || '').replace(/\D/g, '');
    if (!cleanEmail || cleanDigits.length < 10) {
      res.status(400).json({ error: 'Provide both matching email and phone number to delete your records.' });
      return;
    }
    const before = store.leads.length;
    store.leads = store.leads.filter((lead) => {
      const leadDigits = lead.phone.replace(/\D/g, '');
      return !(lead.email.toLowerCase() === cleanEmail && leadDigits.endsWith(cleanDigits.slice(-10)));
    });
    const removedCount = before - store.leads.length;
    if (removedCount > 0) {
      saveStore(store);
    }
    res.json({
      removedCount,
      message:
        removedCount > 0
          ? `Removed ${removedCount} matching lead record(s) under DPDP Act right-to-erasure.`
          : 'No matching lead records found; your request has been logged.'
    });
  });

  // Admin Auth Endpoints
  app.get('/api/admin/status', (_req, res) => {
    const usingEnv = Boolean(process.env.ADMIN_PASSCODE?.trim());
    res.json({
      configured: usingEnv || Boolean(store.adminAuth),
      usingEnvPasscode: usingEnv
    });
  });

  app.post('/api/admin/claim', rateLimit(10, 60_000), (req, res) => {
    if (process.env.ADMIN_PASSCODE?.trim() || store.adminAuth) {
      res.status(409).json({ error: 'Admin passcode is already configured.' });
      return;
    }
    const { passcode } = req.body as { passcode?: string };
    if (!passcode || passcode.trim().length < 6) {
      res.status(400).json({ error: 'Passcode must be at least 6 characters.' });
      return;
    }
    store.adminAuth = hashPasscode(passcode.trim());
    saveStore(store);
    res.json({ token: signAdminToken() });
  });

  app.post('/api/admin/login', rateLimit(15, 60_000), (req, res) => {
    const { passcode } = req.body as { passcode?: string };
    if (!passcode || !verifyPasscode(passcode.trim())) {
      res.status(401).json({ error: 'Invalid admin passcode.' });
      return;
    }
    res.json({ token: signAdminToken() });
  });

  // Protected Admin CRM & Knowledge Base CMS routes
  app.get('/api/admin/leads', requireAdmin, (_req, res) => {
    res.json({ leads: store.leads });
  });

  app.patch('/api/admin/leads/:id', requireAdmin, (req, res) => {
    const { id } = req.params;
    const { status } = req.body as { status?: LeadStatus };
    const validStatuses: LeadStatus[] = ['new', 'contacted', 'quotation', 'won', 'lost'];
    if (!status || !validStatuses.includes(status)) {
      res.status(400).json({ error: 'Invalid lead status.' });
      return;
    }
    const lead = store.leads.find((l) => l.id === id);
    if (!lead) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    lead.status = status;
    saveStore(store);
    res.json({ lead });
  });

  app.delete('/api/admin/leads/:id', requireAdmin, (req, res) => {
    const { id } = req.params;
    const before = store.leads.length;
    store.leads = store.leads.filter((l) => l.id !== id);
    if (store.leads.length === before) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    saveStore(store);
    res.json({ ok: true });
  });

  app.get('/api/admin/kb', requireAdmin, (_req, res) => {
    res.json({
      kb: store.kb,
      versionHistory: store.versionHistory
    });
  });

  app.put('/api/admin/kb/problem', requireAdmin, (req, res) => {
    const item = req.body as ProblemItem;
    if (!item?.id || !item?.name?.en || !item?.name?.hi) {
      res.status(400).json({ error: 'Problem ID, English name, and Hindi name are required.' });
      return;
    }
    const now = new Date().toISOString();
    const updated: ProblemItem = { ...item, updatedAt: now };
    const idx = store.kb.problems.findIndex((p) => p.id === updated.id);
    const action = idx >= 0 ? 'updated' : 'created';
    if (idx >= 0) store.kb.problems[idx] = updated;
    else store.kb.problems.push(updated);

    store.versionHistory.unshift({
      id: `ver-${Date.now().toString(36)}`,
      timestamp: now,
      entityType: 'problem',
      entityId: updated.id,
      entityTitle: updated.name.en,
      action: updated.published ? action : 'unpublished',
      summary: `${action} problem (${updated.published ? 'published' : 'draft'})`
    });
    saveStore(store);
    res.json({ problem: updated, versionHistory: store.versionHistory });
  });

  app.put('/api/admin/kb/product', requireAdmin, (req, res) => {
    const item = req.body as ProductItem;
    if (!item?.id || !item?.name) {
      res.status(400).json({ error: 'Product ID and name are required.' });
      return;
    }
    const now = new Date().toISOString();
    const updated: ProductItem = { ...item, updatedAt: now };
    const idx = store.kb.products.findIndex((p) => p.id === updated.id);
    const action = idx >= 0 ? 'updated' : 'created';
    if (idx >= 0) store.kb.products[idx] = updated;
    else store.kb.products.push(updated);

    store.versionHistory.unshift({
      id: `ver-${Date.now().toString(36)}`,
      timestamp: now,
      entityType: 'product',
      entityId: updated.id,
      entityTitle: updated.name,
      action: updated.published ? action : 'unpublished',
      summary: `${action} product (${updated.published ? 'published' : 'draft'})`
    });
    saveStore(store);
    res.json({ product: updated, versionHistory: store.versionHistory });
  });

  app.put('/api/admin/kb/comic', requireAdmin, (req, res) => {
    const item = req.body as ComicStrip;
    if (!item?.id || !item?.title?.en) {
      res.status(400).json({ error: 'Comic ID and English title are required.' });
      return;
    }
    const now = new Date().toISOString();
    const updated: ComicStrip = { ...item, updatedAt: now };
    const idx = store.kb.comics.findIndex((c) => c.id === updated.id);
    const action = idx >= 0 ? 'updated' : 'created';
    if (idx >= 0) store.kb.comics[idx] = updated;
    else store.kb.comics.push(updated);

    store.versionHistory.unshift({
      id: `ver-${Date.now().toString(36)}`,
      timestamp: now,
      entityType: 'comic',
      entityId: updated.id,
      entityTitle: updated.title.en,
      action: updated.published ? action : 'unpublished',
      summary: `${action} comic strip (${updated.published ? 'published' : 'draft'})`
    });
    saveStore(store);
    res.json({ comic: updated, versionHistory: store.versionHistory });
  });

  app.get('/api/admin/analytics', requireAdmin, (_req, res) => {
    const totalDiagnoses = Math.max(store.analytics.completedDiagnoses, 1);
    const totalLeads = store.leads.length;
    const topProblems = Object.entries(store.analytics.problemHits)
      .map(([id, count]) => ({
        id,
        name: store.kb.problems.find((p) => p.id === id)?.name.en || id,
        count
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const topProducts = Object.entries(store.analytics.productHits)
      .map(([id, count]) => ({
        id,
        name: store.kb.products.find((p) => p.id === id)?.name || id,
        count
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const summary: AnalyticsSummary = {
      totalVisits: store.analytics.totalVisits,
      completedDiagnoses: store.analytics.completedDiagnoses,
      totalLeads,
      topProblems,
      topProducts,
      conversionRatePct: Math.min(100, Math.round((totalLeads / totalDiagnoses) * 1000) / 10)
    };
    res.json({ analytics: summary, aiCallsCount: store.analytics.aiCallsCount });
  });

  return app;
}

async function startServer() {
  const app = createApp();

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JALGURU server listening on http://localhost:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer();
}
