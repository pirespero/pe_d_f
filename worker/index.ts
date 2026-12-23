export interface Env {
  GEMINI_API_KEY: string;
  GEMINI_VOICE_NAME: string;
  ALLOWED_ORIGINS?: string;
}

interface TtsPayload {
  texto?: string;
  tipo?: "leitura" | "persona";
  voz?: string;
}

const MAX_CHARS = 2200;
const ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-lite-tts:generateContent";

const ESTILOS: Record<"leitura" | "persona", string> = {
  leitura:
    "Voz masculina brasileira natural, descontraída e clara, ritmo fluido de leitura de livro sem parecer robótico ou formal demais.",
  persona:
    "Mesma voz masculina brasileira, tom irônico, impaciente e bem-humorado de amigo tirando sarro de leve, pausas curtas e naturais.",
};

function corsHeaders(origin: string | null, env: Env): HeadersInit {
  const permitidas = (env.ALLOWED_ORIGINS ?? "http://localhost:5173")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  const liberada =
    origin && (permitidas.includes("*") || permitidas.includes(origin))
      ? origin
      : permitidas[0] ?? "";

  return {
    "Access-Control-Allow-Origin": liberada,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

function json(data: unknown, status: number, cors: HeadersInit): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(request.headers.get("Origin"), env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "POST") {
      return json({ erro: "Método não permitido." }, 405, cors);
    }

    let body: TtsPayload;
    try {
      body = (await request.json()) as TtsPayload;
    } catch {
      return json({ erro: "JSON inválido." }, 400, cors);
    }

    const texto = (body.texto ?? "").trim();
    const tipo = body.tipo === "persona" ? "persona" : "leitura";
    const vozEscolhida = (body.voz ?? "").trim() || env.GEMINI_VOICE_NAME;

    if (!texto) {
      return json({ erro: "Texto vazio." }, 400, cors);
    }
    if (texto.length > MAX_CHARS) {
      return json({ erro: `Bloco acima de ${MAX_CHARS} caracteres.` }, 413, cors);
    }

    const geminiBody = {
      contents: [
        {
          parts: [
            {
              text: texto,
              speech_metadata: { style: ESTILOS[tipo] },
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: vozEscolhida,
            },
          },
        },
      },
    };

    const resp = await fetch(`${ENDPOINT}?key=${encodeURIComponent(env.GEMINI_API_KEY)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(geminiBody),
    });

    if (resp.status === 429) {
      return json({ erro: "Cota gratuita atingida por enquanto.", codigo: "QUOTA" }, 429, cors);
    }
    if (!resp.ok) {
      const detalhe = await resp.text();
      return json({ erro: "Falha no serviço TTS.", detalhe: detalhe.slice(0, 300) }, 502, cors);
    }

    const data = (await resp.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { mimeType?: string; data?: string };
          }>;
        };
      }>;
    };

    const inline = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
    if (!inline?.data) {
      return json({ erro: "Resposta sem áudio." }, 502, cors);
    }

    return json(
      {
        mimeType: inline.mimeType ?? "audio/L16;rate=24000",
        data: inline.data,
        voz: vozEscolhida,
      },
      200,
      cors,
    );
  },
};
