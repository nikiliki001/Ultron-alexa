import { NextRequest, NextResponse } from 'next/server';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY!;
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`;

// 1. Definimos las herramientas (Tools) que Gemini puede decidir usar
const tools = [
  {
    functionDeclarations: [
      {
        name: 'guardar_nota_notion',
        description: 'Guarda una nota rápida o tarea en Notion.',
        parameters: {
          type: 'OBJECT',
          properties: {
            titulo: { type: 'STRING', description: 'Título corto de la nota' },
            contenido: { type: 'STRING', description: 'Detalle o texto de la nota' },
          },
          required: ['titulo', 'contenido'],
        },
      },
      {
        name: 'crear_evento_calendario',
        description: 'Crea un evento en Google Calendar.',
        parameters: {
          type: 'OBJECT',
          properties: {
            titulo: { type: 'STRING', description: 'Nombre del evento' },
            fechaInicioISO: { type: 'STRING', description: 'Fecha y hora en formato ISO 8601 (ej: 2026-12-18T16:00:00-03:00)' },
          },
          required: ['titulo', 'fechaInicioISO'],
        },
      },
      {
        name: 'controlar_spotify',
        description: 'Controla la reproducción de Spotify (pausar, siguiente o reproducir una canción/artista).',
        parameters: {
          type: 'OBJECT',
          properties: {
            accion: { type: 'STRING', enum: ['play', 'pause', 'next'] },
            busqueda: { type: 'STRING', description: 'Canción o artista si la acción es play' },
          },
          required: ['accion'],
        },
      },
    ],
  },
];

// 2. Funciones reales que conectan con cada API
async function guardarEnNotion(titulo: string, contenido: string) {
  const NOTION_TOKEN = process.env.NOTION_TOKEN;
  const DATABASE_ID = process.env.NOTION_DATABASE_ID;
  if (!NOTION_TOKEN || !DATABASE_ID) return 'Faltan las credenciales de Notion en Vercel.';

  const res = await fetch('https://api.notion.com/v1/pages', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${NOTION_TOKEN}`,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28',
    },
    body: JSON.stringify({
      parent: { database_id: DATABASE_ID },
      properties: {
        Name: { title: [{ text: { content: titulo } }] },
      },
      children: [
        {
          object: 'block',
          type: 'paragraph',
          paragraph: { rich_text: [{ type: 'text', text: { content: contenido } }] },
        },
      ],
    }),
  });

  return res.ok ? `Listo, guardé "${titulo}" en Notion.` : 'No pude guardar la nota en Notion.';
}

// Helper para responder en el formato exacto de Alexa
function alexaResponse(text: string, endSession = false) {
  return NextResponse.json({
    version: '1.0',
    response: {
      outputSpeech: {
        type: 'PlainText',
        text,
      },
      reprompt: {
        outputSpeech: {
          type: 'PlainText',
          text: '¿Necesitas algo más?',
        },
      },
      shouldEndSession: endSession,
    },
  });
}

// Health check opcional para probar en el navegador
export async function GET() {
  return NextResponse.json({ status: 'Ultron endpoint activo' });
}

// 3. Handler principal que recibe las peticiones de tu Echo Pop
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const requestType = body.request?.type;

    if (requestType === 'LaunchRequest') {
      return alexaResponse('Ultron en línea. ¿En qué te ayudo?');
    }

    if (requestType === 'SessionEndedRequest') {
      return alexaResponse('Hasta luego.', true);
    }

    if (requestType === 'IntentRequest') {
      const intentName = body.request.intent.name;

      if (intentName === 'AMAZON.StopIntent' || intentName === 'AMAZON.CancelIntent') {
        return alexaResponse('Desconectando.', true);
      }

      if (intentName === 'ChatIntent') {
        const userQuery = body.request.intent.slots?.query?.value;
        if (!userQuery) {
          return alexaResponse('No alcancé a escuchar tu pregunta.');
        }

        // Enviamos la consulta a Gemini con la fecha/hora actual de Chile
        const geminiRes = await fetch(GEMINI_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{
                text: `Eres Ultron, un asistente de voz conciso y natural. Responde sin markdown (sin asteriscos ni viñetas). La fecha y hora actual en Talca, Chile es ${new Date().toISOString()}. Si el usuario pide guardar una nota, agendar algo o usar Spotify, usa la herramienta correspondiente.`
              }]
            },
            contents: [{ role: 'user', parts: [{ text: userQuery }] }],
            tools,
          }),
        });

        const data = await geminiRes.json();
        const part = data.candidates?.[0]?.content?.parts?.[0];

        // ¿Gemini decidió ejecutar una herramienta?
        if (part?.functionCall) {
          const { name, args } = part.functionCall;

          if (name === 'guardar_nota_notion') {
            const resultado = await guardarEnNotion(args.titulo, args.contenido);
            return alexaResponse(resultado);
          }

          if (name === 'crear_evento_calendario') {
            // Aquí conectaremos Google Calendar en el siguiente paso
            return alexaResponse(`Entendido, el módulo de calendario recibió: ${args.titulo}.`);
          }

          if (name === 'controlar_spotify') {
            // Aquí conectaremos Spotify Web API en el siguiente paso
            return alexaResponse(`Entendido, enviando comando ${args.accion} a Spotify.`);
          }
        }

        // Respuesta normal de voz
        const replyText = part?.text || 'No obtuve respuesta de Gemini.';
        return alexaResponse(replyText);
      }
    }

    return alexaResponse('No entendí ese comando.');
  } catch (error) {
    console.error('Error en Ultron:', error);
    return alexaResponse('Ocurrió un error en el servidor.');
  }
}
