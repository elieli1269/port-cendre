/**
 * Groq AI dialogue engine — gives NPCs realistic, intelligent, multi-turn conversations
 * with dynamic follow-up reply suggestions tailored to each turn.
 */

const GROQ_API_KEY = import.meta.env.VITE_GROQ_KEY ?? "";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = "llama-3.3-70b-versatile";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type AiDialogueTurn = {
  reply: string;
  suggestions: string[];
};

export type DialogueContext = {
  playerHasWeapon: boolean;
  playerWanted: number;
  playerMoney: number;
  playerHealth: number;
  timeOfDay: string;
  location: string;
};

export type NpcProfile = {
  id: number;
  name: string;
  role: string;
  isBarman?: boolean;
  isDeskOfficer?: boolean;
  isPolice?: boolean;
  kind: string;
};

/** Per-NPC conversation memory */
const conversations = new Map<number, ChatMessage[]>();

const PERSONAS = [
  "Tu es un pilote de rue passionné qui connaît les meilleurs chronos sur le circuit Grand Prix et les voitures garées en ville.",
  "Tu es un peu parano et nerveux : tu dois de l'argent à des types louches et tu surveilles toujours les voitures de police.",
  "Tu es un habitué branché du Café Vice : tu adores l'espresso, la musique lounge et tu connais tous les potins du quartier.",
  "Tu es un ancien mécanicien qui bricole des supercars et qui rêve de piloter l'avion garé à l'aéroport de Port-Cendre.",
  "Tu es un débrouillard rusé des rues de Vice City : tu sais où trouver des raccourcis, des trousses de soin et comment semer les flics.",
];

function buildSystemPrompt(npc: NpcProfile, context: DialogueContext): string {
  const base = `Tu es ${npc.name}, un habitant réel de Port-Cendre (Vice City).
Règles strictes :
- Réponds toujours en français naturel, vivant, crédible et spontané (1 à 3 phrases max).
- Adapte ton ton à ce que le joueur vient de dire : pose-lui parfois une question en retour, rebondis sur ses propos, exprime une vraie opinion ou une anecdote sur la ville (Café Vice, circuit Grand Prix, commissariat, aéroport, supercars, police).
- Ne répète JAMAIS les mêmes phrases bateau. Varie tes réponses et fais avancer la discussion.
- Ne sors jamais de ton personnage et ne mentionne jamais que tu es une IA.
- Tu DOIS répondre uniquement en JSON valide de la forme :
  {"reply": "ta réponse au joueur", "suggestions": ["réponse naturelle 1 du joueur", "réponse naturelle 2 du joueur"]}
- Les "suggestions" sont 2 courtes répliques/questions variées et contextuelles que le joueur pourrait te répondre juste après (en tutoyant ou vouvoyant selon le contexte, max 8 mots chacune, jamais deux fois les mêmes).`;

  let personality = "";
  if (npc.isBarman) {
    personality = `
Personnalité : Tu es Rico, le barman charismatique du Café Vice. Accent chaleureux, tu appelles souvent les clients "amigo" ou "chef". Tu sers des espressos (5 $) et des cocktails Vice City (12 $), tu connais toutes les rumeurs de la rue.`;
  } else if (npc.isDeskOfficer) {
    personality = `
Personnalité : Tu es Officier Vance au commissariat de Vice City PD. Fatigué mais lucide et un peu sarcastique, tu gères les plaintes et les amendes (30 $ pour effacer les étoiles).`;
  } else if (npc.isPolice) {
    personality = `
Personnalité : Tu es un policier en patrouille à Vice City, sérieux et vigilant.`;
  } else {
    const hash = npc.name.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
    personality = `\nPersonnalité : ${PERSONAS[hash % PERSONAS.length]}`;
  }

  let situation = `\nLieu actuel : ${context.location}.`;
  situation += `\nSanté du joueur : ${Math.round(context.playerHealth)}%, Argent : ${context.playerMoney} $.`;
  if (context.playerHasWeapon) {
    situation += "\n⚠️ ATTENTION : Le joueur tient une arme à la main en ce moment ! Réagis avec tension ou peur.";
  }
  if (context.playerWanted > 0) {
    situation += `\n🚨 ALERTE : Le joueur est recherché par la police (${context.playerWanted} étoile(s)).`;
  }

  return `${base}${personality}\n\nContexte immédiat :${situation}`;
}

function getHistory(npcId: number): ChatMessage[] {
  let hist = conversations.get(npcId);
  if (!hist) {
    hist = [];
    conversations.set(npcId, hist);
  }
  return hist;
}

function parseAiTurn(raw: string, fallbackReply: string, fallbackSuggestions: string[]): AiDialogueTurn {
  try {
    const cleaned = raw.trim().replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const parsed = JSON.parse(cleaned) as { reply?: unknown; suggestions?: unknown };
    const reply = typeof parsed.reply === "string" && parsed.reply.trim() ? parsed.reply.trim() : fallbackReply;
    const suggestions = Array.isArray(parsed.suggestions)
      ? parsed.suggestions.filter((s): s is string => typeof s === "string" && s.trim().length > 0).slice(0, 2)
      : fallbackSuggestions;
    return {
      reply,
      suggestions: suggestions.length > 0 ? suggestions : fallbackSuggestions,
    };
  } catch {
    return {
      reply: raw.trim() || fallbackReply,
      suggestions: fallbackSuggestions,
    };
  }
}

async function callGroqJson(messages: ChatMessage[], temperature = 0.9, maxTokens = 220): Promise<string | null> {
  if (!GROQ_API_KEY) return null;
  try {
    const response = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        max_tokens: maxTokens,
        temperature,
        top_p: 0.92,
        response_format: { type: "json_object" },
      }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    return data.choices?.[0]?.message?.content ?? null;
  } catch {
    return null;
  }
}

/** Generate a dynamic, context-aware greeting + initial reply suggestions */
export async function getGreeting(npc: NpcProfile, context: DialogueContext): Promise<AiDialogueTurn> {
  const hist = getHistory(npc.id);
  const returning = hist.length > 0;
  const systemPrompt = buildSystemPrompt(npc, context);

  const promptHint = returning
    ? "(Le joueur revient te voir un peu plus tard. Fais référence naturellement à votre dernière discussion ou à la situation actuelle, sans te répéter.)"
    : "(Le joueur s'approche de toi pour engager la conversation. Lance un sujet spontané ou une remarque liée au lieu et à la situation.)";

  const fallbackReply = getDefaultGreeting(npc, context);
  const fallbackSuggestions = getFallbackSuggestions(npc, context);

  const raw = await callGroqJson(
    [
      { role: "system", content: systemPrompt },
      ...hist.slice(-6),
      { role: "user", content: promptHint },
    ],
    0.95,
    200,
  );

  if (!raw) return { reply: fallbackReply, suggestions: fallbackSuggestions };
  const turn = parseAiTurn(raw, fallbackReply, fallbackSuggestions);
  hist.push({ role: "assistant", content: turn.reply });
  if (hist.length > 16) hist.splice(0, hist.length - 16);
  return turn;
}

/** Send a player message to an NPC and get a smart reply + dynamic follow-up options */
export async function chatWithNpc(
  npc: NpcProfile,
  playerMessage: string,
  context: DialogueContext,
): Promise<AiDialogueTurn> {
  const hist = getHistory(npc.id);
  const systemPrompt = buildSystemPrompt(npc, context);

  hist.push({ role: "user", content: playerMessage });
  if (hist.length > 16) hist.splice(0, hist.length - 16);

  const fallbackReply = getFallbackResponse(npc);
  const fallbackSuggestions = getFallbackSuggestions(npc, context);

  const raw = await callGroqJson(
    [{ role: "system", content: systemPrompt }, ...hist],
    0.9,
    240,
  );

  if (!raw) return { reply: fallbackReply, suggestions: fallbackSuggestions };
  const turn = parseAiTurn(raw, fallbackReply, fallbackSuggestions);
  hist.push({ role: "assistant", content: turn.reply });
  if (hist.length > 16) hist.splice(0, hist.length - 16);
  return turn;
}

function getFallbackSuggestions(npc: NpcProfile, context: DialogueContext): string[] {
  if (context.playerHasWeapon) {
    return ["Je range mon arme, t'inquiète.", "Dis-moi tout ce que tu sais en ville."];
  }
  if (npc.isBarman) {
    return ["Quelles sont les dernières rumeurs du quartier ?", "Tu connais de bonnes caisses à conduire ?"];
  }
  if (npc.isDeskOfficer) {
    return ["Il y a beaucoup d'agitation aujourd'hui ?", "Où sont les patrouilles en ce moment ?"];
  }
  const pools = [
    ["T'as vu une belle voiture passer ?", "Tu traînes souvent au Café Vice ?"],
    ["Comment tu trouves l'ambiance à Port-Cendre ?", "Tu sais qui fait la course sur le circuit ?"],
    ["Fais gaffe, les flics rôdent dans le coin.", "Tu fais quoi de beau aujourd'hui ?"],
  ];
  return pools[Math.floor(Math.random() * pools.length)];
}

function getFallbackResponse(npc: NpcProfile): string {
  if (npc.isBarman) return "Avec la musique ici j'ai failli rater ça, amigo ! Dis-moi tout.";
  if (npc.isDeskOfficer) return "Mmh, intéressant. Restez vigilant dans les rues de Port-Cendre.";
  const lines = [
    "Franchement, à Port-Cendre il se passe toujours un truc de fou...",
    "Tu sais, j'ai vu une Ferrari passer à fond vers le circuit tout à l'heure.",
    "Fais attention du côté du commissariat, ils rigolent pas aujourd'hui.",
    "Si tu veux souffler un peu, passe prendre un espresso chez Rico.",
  ];
  return lines[Math.floor(Math.random() * lines.length)];
}

function getDefaultGreeting(npc: NpcProfile, context: DialogueContext): string {
  if (npc.isBarman) {
    return context.playerHasWeapon
      ? "Hé amigo ! Range-moi ce calibre tout de suite, ici on boit un verre au calme !"
      : "Salut amigo ! Qu'est-ce qui t'amène au Café Vice aujourd'hui ?";
  }
  if (npc.isDeskOfficer) {
    return context.playerHasWeapon
      ? "RENGAINEZ VOTRE ARME IMMÉDIATEMENT ! Vous êtes dans un commissariat !"
      : "Commissariat de Vice City. Vous venez signaler quelque chose ou juste discuter ?";
  }
  if (npc.isPolice) {
    return context.playerHasWeapon
      ? "LÂCHEZ VOTRE ARME ! MAINTENANT !"
      : "Tout est calme dans votre secteur, citoyen ?";
  }
  return context.playerHasWeapon
    ? "Hé doucement ! Baisse ton arme, je veux pas d'ennuis !"
    : "Salut ! T'as vu l'ambiance en ville aujourd'hui ?";
}

export function clearNpcMemory(npcId: number): void {
  conversations.delete(npcId);
}

/** Generate AI-powered ambient chatter for NPCs in the café */
export async function getAmbientChatter(npcName: string): Promise<string> {
  if (!GROQ_API_KEY) return "";
  try {
    const response = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          {
            role: "system",
            content: `Tu es ${npcName}, un client du Café Vice à Port-Cendre.
Dis une remarque courte, spontanée et vivante à haute voix (1 phrase max, en français) sur la musique, la Ferrari sur le circuit, l'avion de l'aéroport, les flics ou ton café.`,
          },
          { role: "user", content: "(Dis une phrase d'ambiance naturelle)" },
        ],
        max_tokens: 55,
        temperature: 1.0,
      }),
    });
    if (!response.ok) return "";
    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return data.choices?.[0]?.message?.content?.trim() ?? "";
  } catch {
    return "";
  }
}
