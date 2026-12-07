// Small talk (Day 10f): greetings, thanks, goodbyes, "how are you", "are you a bot?". Deterministic and warm, no AI
// needed. A greeting followed by a real question ("hi, where is my receipt?") is stripped and the question answered.
const GREET = /^(hi+|hello+|hey+|hiya|salaam|salam|assalam[ou]?\s*alaikum|as-?salamu?\s*alaykum|good (morning|afternoon|evening))\b[\s,!.]*/i;
const THANKS = /^(thanks|thank you|thx|ty|jazak ?allah( ?khair(an)?)?|much appreciated|appreciate it)\b/i;
const BYE = /^(bye|goodbye|see you|that'?s all|that is all|no thanks|nothing else|i'?m good|im good|all good)\b/i;
const HOW = /^(how are you|how r u|how are u|how's it going|hows it going)\b/i;
const WHO = /^(are you (a |an )?(bot|robot|human|real|ai|person)|who are you|what are you\??$|who am i (talking|speaking|chatting) (to|with)|who is this|is this (a |an )?(bot|ai|human|real person))\b/i;
const HELP = /^(i have (a|some) questions?|i need (some )?help|can you help( me)?|i have a query|quick question)[\s.!?]*$/i;
const OK = /^(ok|okay|k|cool|great|got it|alright|sure|perfect|nice)[\s.!]*$/i;

export function smallTalk(text, client) {
  const t = String(text).trim(), org = client.org_name, bot = client.bot_name;
  const menu = client.quick_replies || [];
  const salaam = /salaam|salam|alaikum|alaykum/i.test(t);
  if (GREET.test(t)) {
    const rest = t.replace(GREET, '').trim();
    if (HELP.test(rest.replace(/^[,.!\s]+/, ''))) return { reply: `${salaam ? 'Wa alaikum assalam!' : 'Hi there!'} Of course, I'm happy to help. What would you like to know?`, quick_replies: menu };
    if (rest.split(/\s+/).filter(Boolean).length >= 2 && !HOW.test(rest)) return { rest };
    return { reply: `${salaam ? 'Wa alaikum assalam!' : 'Hi there!'} I'm ${bot}, ${org}'s assistant. I can tell you about our work, or help with a donation, a receipt or a monthly gift. What can I help you with today?`, quick_replies: menu };
  }
  if (HELP.test(t)) return { reply: `Of course, I'm happy to help! What would you like to know?`, quick_replies: menu };
  if (HOW.test(t)) return { reply: `I'm doing well, thank you for asking! How can I help you today?`, quick_replies: menu };
  if (WHO.test(t) && t.split(/\s+/).length <= 8)
    return { links: client.links.about ? [client.links.about] : [], reply: `I'm ${bot}, an AI assistant for ${org}. I can answer questions and point you to the right page, and if you'd like a real person, I can connect you with our Donor Care team at any time.`, quick_replies: [...menu.filter(q => !/person/i.test(q)).slice(0, 3), 'Talk to a person'] };
  if (THANKS.test(t)) {
    const rest = t.replace(THANKS, '').replace(/^[\s,!.]*(so much|a lot|for (your|the) (help|work|reply|answer))?[\s,!.]*/i, '').trim();
    if (/\?/.test(rest) || rest.split(/\s+/).filter(Boolean).length >= 4) return { rest };
    return { reply: `You're very welcome! Is there anything else I can help you with?`, quick_replies: menu };
  }
  if (BYE.test(t)) return { reply: `Thank you for reaching out to ${org}. Take care, and feel free to come back any time!`, quick_replies: [] };
  if (OK.test(t)) return { reply: `Great! Is there anything else I can help you with?`, quick_replies: menu };
  return null;
}
