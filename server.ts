import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '15mb' }));

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'siyakhonga-student-application-center' });
});

// Admin endpoint: Extract and structure uploaded prospectus (PDF base64 or raw text)
app.post('/api/prospectus/extract', async (req, res) => {
  try {
    const { institutionName, institutionType, year, rawText, pdfBase64 } = req.body as {
      institutionName?: string;
      institutionType?: string;
      year?: string;
      rawText?: string;
      pdfBase64?: string;
    };

    if (!institutionName || (!rawText && !pdfBase64)) {
      return res.status(400).json({
        error: 'Please provide an institution name and either prospectus text or a PDF file.',
      });
    }

    const ai = getGeminiClient();

    const instruction = `You are an academic admissions data extractor for Siyakhonga Pty Ltd (Student Application Center).
Extract structured admissions facts from the provided ${institutionType || 'University'} prospectus for ${institutionName} (${year || '2026/2027'}).
Output concise, scannable plain text (maximum 18,000 characters) covering:
1. Key Faculties and Qualifications Offered
2. Minimum APS Requirements and Compulsory High School Subjects (e.g. Mathematics, Physical Sciences, English)
3. Application Opening/Closing Dates and Portal Notes
4. Application Fee Policy (Free vs Paid) and NBT/Portfolio Requirements
Keep all numbers and percentages exact. Do not invent facts not present in the source.`;

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

    if (pdfBase64 && typeof pdfBase64 === 'string') {
      const cleanBase64 = pdfBase64.replace(/^data:application\/pdf;base64,/, '');
      parts.push({
        inlineData: {
          mimeType: 'application/pdf',
          data: cleanBase64,
        },
      });
      parts.push({
        text: `${instruction}\n\nExtract the key admissions rules from this attached PDF prospectus.`,
      });
    } else if (rawText && typeof rawText === 'string') {
      parts.push({
        text: `${instruction}\n\nSOURCE PROSPECTUS CONTENT:\n${rawText.slice(0, 80000)}`,
      });
    }

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts },
    });

    const extracted = (response.text || '').trim();
    if (!extracted) {
      return res.status(502).json({
        error: 'Unable to extract structured text from the provided prospectus.',
      });
    }

    const summaryPrompt = `Summarize the following extracted prospectus for ${institutionName} (${year || '2026'}) in 2 clear sentences (max 300 characters) for prospective South African students:\n\n${extracted.slice(0, 4000)}`;
    const summaryResp = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: summaryPrompt,
    });

    const summary = (summaryResp.text || `${institutionName} ${year || ''} official prospectus reference.`).trim().slice(0, 950);

    return res.json({
      extractedContent: extracted.slice(0, 38000),
      summary,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Prospectus extraction failed.';
    console.error('Prospectus extract error:', message);
    return res.status(500).json({ error: message });
  }
});

// Client & Public endpoint: Answer student/parent questions grounded in uploaded prospectuses
app.post('/api/prospectus/ask', async (req, res) => {
  try {
    const { question, prospectuses, studentAps } = req.body as {
      question?: string;
      studentAps?: number;
      prospectuses?: Array<{
        institutionName: string;
        institutionType: string;
        year: string;
        title: string;
        extractedContent: string;
      }>;
    };

    if (!question || typeof question !== 'string' || question.trim().length < 2) {
      return res.status(400).json({ error: 'Please enter a valid question.' });
    }

    const ai = getGeminiClient();

    const knowledgeBlock =
      Array.isArray(prospectuses) && prospectuses.length > 0
        ? prospectuses
            .map(
              (p, idx) =>
                `[PROSPECTUS ${idx + 1}: ${p.institutionName} (${p.institutionType}, ${p.year}) — ${p.title}]\n${p.extractedContent.slice(0, 12000)}`
            )
            .join('\n\n---\n\n')
        : 'No custom prospectuses uploaded yet.';

    const apsContext =
      typeof studentAps === 'number' && studentAps > 0
        ? `The learner's current estimated APS score is ${studentAps} points.`
        : '';

    const systemInstruction = `You are the official Siyakhonga Student Application Center Prospectus Assistant.
Your role is to help South African learners and parents understand admission requirements, APS cutoffs, compulsory subjects, application portals (Coltech for TVETs, ITS Enabler, Native portals), and Siyakhonga packages.
CRITICAL GROUNDING RULE:
- Answer using ONLY the uploaded prospectus documents provided below whenever they cover the institution asked about.
- Explicitly cite which uploaded prospectus (institution name and year) your answer comes from.
- If the uploaded prospectuses do not contain the specific institution or degree requested, state clearly that the administrator has not uploaded that specific prospectus yet, provide helpful general South African tertiary guidance if relevant, and advise contacting Siyakhonga advisors at Office@siyakhonga.com or WhatsApp 063 866 6974.
- Be warm, concise, accurate, and practical. Do not fabricate cutoff numbers.`;

    const prompt = `${apsContext ? apsContext + '\n\n' : ''}UPLOADED PROSPECTUS KNOWLEDGE BASE:\n${knowledgeBlock}\n\nUSER QUESTION:\n${question.trim()}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
      },
    });

    const answer = (response.text || '').trim();
    if (!answer) {
      return res.status(502).json({ error: 'No response generated from the Prospectus Assistant.' });
    }

    return res.json({ answer });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to answer prospectus question.';
    console.error('Prospectus ask error:', message);
    return res.status(500).json({ error: message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Siyakhonga server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
