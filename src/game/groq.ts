/**
 * Groq AI dialogue engine — gives bots realistic AI-powered conversations.
 * Uses Groq's blazing-fast LLM API (llama-3.3-70b-versatile).
 */

const GROQ_API_KEY = import.meta.env.VITE_GROQ_KEY ?? "";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = "llama-3.3-70b-versatile";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/** Per-NPC conversation memory */
export type NpcConversation = {
  npcId: number;
  history: ChatMessage[];
};

const conversations = new Map<number, NpcConversation>();

/** Build the system prompt for a given NPC with rich context */
function buildSystemPrompt(npc: {
  name: string;
  role: string;
  isBarman?: boolean;
  isDeskOfficer?: boolean;
  isPolice?: boolean;
  kind: string;
}, context: {
  playerHasWeapon: boolean;
  playerWanted: number;
  playerMoney: number;
  playerHealth: number;
  timeOfDay: string;
  location: string;
}): string {
  const base = `Tu es ${npc.name}, un personnage de Vice City (Port-Cendre).
Tu parles en français, de façon naturelle et vivante. Tu es un vrai habitant de cette ville.
Tu réagis aux actions du joueur. Tu as ta propre personnalité et tes propres opinions.
Tes réponses sont courtes (1-3 phrases max), naturelles, avec de l'argot quand c'est approprié.
Tu ne sors JAMAIS du personnage. Tu ne mentionnes jamais que tu es une IA.`;

  let personality = "";

  if (npc.isBarman) {
    personality = `
Tu es le barman du Café Vice, un bar tendance dans le quartier chaud de Vice City.
Tu es charismatique, cool, tu connais tous les potins de la ville.
Tu sers des boissons et tu discutes avec tes clients.
Tu as un accent cubain léger. Tu appelles les gens "amigo", "chef", "hermano".
Tu connais les bruits de la rue : deals, courses de voitures, flics corrompus.
Si un client sort une arme, tu restes calme mais ferme : "Rengaine ça ici, amigo."`;
  } else if (npc.isDeskOfficer) {
    personality = `
Tu es Officier Vance, un flic de Vice City PD au commissariat.
Tu es las, un peu sarcastique, tu as tout vu dans cette ville.
Tu fais ton boulot mais tu es pas naïf.
Tu peux enregistrer des plaintes, faire payer des amendes.
Si le joueur est recherché, tu le lui rappelles. Tu es professionnel mais humain.`;
  } else if (npc.isPolice) {
    personality = `
Tu es un policier en patrouille à Vice City.
Tu es sérieux, autoritaire. Tu fais respecter la loi.
Si le joueur a une arme sortie, tu lui ordonnes de la rengainer.
Si le joueur est recherché, tu veux l'arrêter.`;
  } else {
    const personnalities = [
      "Tu es un habitant cool et détendu, tu aimes la plage et les voitures rapides.",
      "Tu es un peu nerveux, tu regardes toujours derrière toi. Tu as des dettes en ville.",
      "Tu es un ancien sportif reconverti en homme d'affaires. Tu parles fort et avec confiance.",
      "Tu es une personne tranquille qui aime se promener et prendre un café au Café Vice.",
      "Tu es un peu voyou sur les bords, tu connais les bons plans de la rue.",
    ];
    // Use npc name hash to get a consistent personality
    const hash = npc.name.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
    personality = personnalities[hash % personnalities.length];
  }

  let situation = "";
  if (context.playerHasWeapon) {
    situation += "\n⚠️ Le joueur a son arme sortie en ce moment ! Réagis à ça !";
  }
  if (context.playerWanted > 0) {
    situation += `\n🚨 Le joueur est recherché par la police (${context.playerWanted} étoile(s)).`;
  }
  situation += `\n💰 Le joueur a ${context.playerMoney} $ sur lui.`;
  situation += `\n❤️ Santé du joueur : ${context.playerHealth}%.`;
  situation += `\n📍 Lieu actuel : ${context.location}.`;

  return `${base}\n${personality}\n\nContexte actuel :${situation}`;
}

/** Get or create conversation for an NPC */
function getConversation(npcId: number): NpcConversation {
  let conv = conversations.get(npcId);
  if (!conv) {
    conv = { npcId, history: [] };
    conversations.set(npcId, conv);
  }
  return conv;
}

/** Send a message to an NPC and get their AI response */
export async function chatWithNpc(
  npc: {
    id: number;
    name: string;
    role: string;
    isBarman?: boolean;
    isDeskOfficer?: boolean;
    isPolice?: boolean;
    kind: string;
  },
  playerMessage: string,
  context: {
    playerHasWeapon: boolean;
    playerWanted: number;
    playerMoney: number;
    playerHealth: number;
    timeOfDay: string;
    location: string;
  },
): Promise<string> {
  const conv = getConversation(npc.id);

  // Build system prompt with current context
  const systemPrompt = buildSystemPrompt(npc, context);

  // Add player message to history
  conv.history.push({ role: "user", content: playerMessage });

  // Keep only last 10 messages to avoid token overflow
  if (conv.history.length > 10) {
    conv.history = conv.history.slice(-10);
  }

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    ...conv.history,
  ];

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
        max_tokens: 150,
        temperature: 0.85,
        top_p: 0.9,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      console.warn("[Groq] API error:", response.status, errText);
      return getFallbackResponse(npc, playerMessage);
    }

    const data = (await response.json()) as {
      choices: { message: { content: string } }[];
    };
    const reply = data.choices?.[0]?.message?.content?.trim() ?? getFallbackResponse(npc, playerMessage);

    // Add assistant reply to history
    conv.history.push({ role: "assistant", content: reply });

    return reply;
  } catch (err) {
    console.warn("[Groq] fetch error:", err);
    return getFallbackResponse(npc, playerMessage);
  }
}

/** Generate an AI-powered greeting when opening dialogue */
export async function getGreeting(
  npc: {
    id: number;
    name: string;
    role: string;
    isBarman?: boolean;
    isDeskOfficer?: boolean;
    isPolice?: boolean;
    kind: string;
  },
  context: {
    playerHasWeapon: boolean;
    playerWanted: number;
    playerMoney: number;
    playerHealth: number;
    timeOfDay: string;
    location: string;
  },
): Promise<string> {
  const conv = getConversation(npc.id);

  // If we already talked, acknowledge it
  const returning = conv.history.length > 0;

  const systemPrompt = buildSystemPrompt(npc, context);
  const userMsg = returning
    ? "(Le joueur revient te parler. Dis-lui quelque chose comme 'Te revoilà !' ou similaire, en restant dans ton personnage.)"
    : "(Le joueur s'approche de toi pour la première fois. Salue-le de façon naturelle, en restant dans ton personnage.)";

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
          { role: "system", content: systemPrompt },
          ...conv.history.slice(-4),
          { role: "user", content: userMsg },
        ],
        max_tokens: 100,
        temperature: 0.9,
      }),
    });

    if (!response.ok) return getDefaultGreeting(npc, context);
    const data = (await response.json()) as {
      choices: { message: { content: string } }[];
    };
    return data.choices?.[0]?.message?.content?.trim() ?? getDefaultGreeting(npc, context);
  } catch {
    return getDefaultGreeting(npc, context);
  }
}

/** Fallback responses when API is unavailable */
function getFallbackResponse(
  npc: { isBarman?: boolean; isDeskOfficer?: boolean; name: string },
  _msg: string,
): string {
  if (npc.isBarman) return "Hmm, je t'entends pas bien avec la musique... Tu veux un verre ?";
  if (npc.isDeskOfficer) return "Mmh, qu'est-ce que vous disiez ? Commissariat Vice PD à votre service.";
  const lines = [
    "Ouais, c'est vrai ça...",
    "Haha, bonne journée à toi aussi !",
    "Tu sais, la vie à Vice City c'est jamais ennuyeux.",
    "J'ai pas le temps là, désolé !",
    "Hé, fais gaffe aux flics dans le coin !",
  ];
  return lines[Math.floor(Math.random() * lines.length)];
}

function getDefaultGreeting(
  npc: { isBarman?: boolean; isDeskOfficer?: boolean; isPolice?: boolean; name: string },
  context: { playerHasWeapon: boolean },
): string {
  if (npc.isBarman) {
    return context.playerHasWeapon
      ? "Hé amigo ! Rengaine ton arme ici, c'est un café pas un stand de tir !"
      : "Bienvenue au Café Vice, amigo ! Qu'est-ce que je te sers ?";
  }
  if (npc.isDeskOfficer) {
    return context.playerHasWeapon
      ? "RENGAINEZ VOTRE ARME IMMÉDIATEMENT ! Vous êtes dans un commissariat !"
      : "Commissariat de Vice City. En quoi puis-je vous aider ?";
  }
  if (npc.isPolice) {
    return context.playerHasWeapon
      ? "LÂCHEZ VOTRE ARME ! MAINTENANT !"
      : "Circulez, il n'y a rien à voir.";
  }
  return context.playerHasWeapon
    ? "Hé doucement ! Rengaine ton arme, calme-toi !"
    : "Salut ! Belle journée à Vice City, non ?";
}

/** Clear a specific NPC's conversation memory (e.g. after death) */
export function clearNpcMemory(npcId: number): void {
  conversations.delete(npcId);
}

/** Generate AI-powered ambient chatter for NPCs in a café */
export async function getAmbientChatter(npcName: string): Promise<string> {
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
            content: `Tu es ${npcName}, un client du Café Vice à Vice City.
Dis une phrase courte et naturelle comme si tu parlais à un autre client du café.
Sois vivant, drôle ou mystérieux. 1 phrase max. En français.`,
          },
          { role: "user", content: "(Dis une phrase d'ambiance au café)" },
        ],
        max_tokens: 50,
        temperature: 1.0,
      }),
    });
    if (!response.ok) return "";
    const data = (await response.json()) as {
      choices: { message: { content: string } }[];
    };
    return data.choices?.[0]?.message?.content?.trim() ?? "";
  } catch {
    return "";
  }
}
