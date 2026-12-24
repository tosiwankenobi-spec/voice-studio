/**
 * Privacy policy and terms of use for Vocalis, in plain language.
 *
 * Every statement here describes what the app actually does today
 * (routes, storage tables, payment flow, AI providers wired in code).
 * Do not add legal claims, certifications, retention periods, or
 * jurisdictions that the product and business have not established.
 */

export const LEGAL_OPERATOR = "Verolane Digital Solutions";
export const LEGAL_CONTACT_EMAIL = "support@verolane.ca";
export const LEGAL_UPDATED = "December 24, 2026";

export type LegalSection = { title: string; body: string[] };

export const PRIVACY_SECTIONS: LegalSection[] = [
  {
    title: "Who runs Vocalis",
    body: [
      `Vocalis is operated by ${LEGAL_OPERATOR}, a Canadian business. This policy explains what information Vocalis collects, why, who processes it for us, and how to ask for it to be deleted. Questions go to ${LEGAL_CONTACT_EMAIL}.`,
    ],
  },
  {
    title: "What we collect",
    body: [
      "Account information: the email address you sign in with, and your plan and credit balance.",
      "Content you create or upload: scripts, recordings, generated clips, videos and images you save, pronunciation entries, brand-kit details, and — if you copy a voice — the voice sample, the spoken consent recording, and your written consent attestation.",
      "Usage records: which AI features you used and how many credits each generation cost, so estimates, balances, and refunds stay exact. If a provider fails, the credit reservation for that attempt is refunded.",
      "Payment information is collected by Stripe at checkout. Vocalis does not receive or store your full card number; we keep the Stripe customer/subscription identifiers and payment status needed to run your plan.",
    ],
  },
  {
    title: "Free tools that stay on your device",
    body: [
      "The free Studio Sound tools, tone generator, teleprompter, and similar browser tools process your audio entirely in your browser. Nothing is uploaded for those tools unless you choose to save a result to your library or send it to another studio.",
    ],
  },
  {
    title: "Who processes your information for us",
    body: [
      "Stripe — payments, subscriptions, and credit-pack purchases.",
      "ElevenLabs — premium and copied voices, voice changing, transcription, and voice isolation. Text you generate with those voices, and voice samples you copy, are sent to ElevenLabs to do that work.",
      "Google (Gemini) — stock voices, translation, and AI image generation. The script text or image description for those features is sent to Google.",
      "fal.ai — AI image and video generation. The image or motion description (and a starting image, when you animate one) is sent to fal.ai to do that work.",
      "Anthropic (Claude) — writing help and Vera's signed-in answers. The text you ask it to work on is sent to Anthropic.",
      "Lovable and Supabase — hosting, sign-in, database, and file storage for your account, scripts, clips, and saved media.",
      "These providers process your information to provide the feature you asked for. We do not sell your personal information.",
    ],
  },
  {
    title: "Browser storage",
    body: [
      "Vocalis uses browser storage to keep you signed in, remember preferences (such as voice favourites), and hold Vera chat threads for the current session. Clearing your browser storage signs you out and removes those local items; it does not delete your account content.",
    ],
  },
  {
    title: "Your content is private to your account",
    body: [
      "Scripts, clips, and videos you save are private to your account. They are only shared if you create a share or review link, and you can revoke a share link. Anyone with a link you created can open what it points to, so treat those links like the file itself.",
    ],
  },
  {
    title: "Deleting your information",
    body: [
      "You can delete individual scripts, clips, and saved media in My Library. Deleting a copied voice in My Voices removes it from ElevenLabs along with its sample and consent recording.",
      `To delete your account and the information tied to it, email ${LEGAL_CONTACT_EMAIL} from the address you sign in with and say you want your Vocalis account deleted. We will confirm what will be removed before deleting it. Some payment records may need to be kept where tax or accounting rules require it.`,
    ],
  },
  {
    title: "Changes and contact",
    body: [
      `If this policy changes, the updated date at the top of this page changes with it. For anything about your information — access, correction, or deletion — contact ${LEGAL_CONTACT_EMAIL}.`,
    ],
  },
];

export const TERMS_SECTIONS: LegalSection[] = [
  {
    title: "The service",
    body: [
      `Vocalis is an AI voice studio operated by ${LEGAL_OPERATOR} (Canada): voiceovers, dialogue, recording cleanup, timeline and video tools, AI images, and free browser audio tools. By using Vocalis you agree to these terms and to the Responsible Use rules.`,
    ],
  },
  {
    title: "Your account",
    body: [
      "You are responsible for activity under your account and for keeping your sign-in secure. Tell us at " +
        LEGAL_CONTACT_EMAIL +
        " if you believe someone else is using your account. Never send us your password or payment card details — support will never ask for them.",
    ],
  },
  {
    title: "Plans, credits, and payments",
    body: [
      "A free trial gives a one-time credit allowance with no card required. Creator is CA$39/month plus tax, renews monthly through Stripe, and can be cancelled at any time; cancellation takes effect at the end of the period you have already paid for, and nothing is charged again after that.",
      "AI generation spends credits at the exact rate shown before you generate. If a provider fails, the credits reserved for that attempt are refunded automatically. One-time credit packs last 12 months from purchase; unused packs are refundable within 14 days, partially used packs are not.",
      "Prices are shown in Canadian dollars plus tax where tax applies. If a price changes, it applies from your next renewal, not retroactively.",
    ],
  },
  {
    title: "Your content and voices",
    body: [
      "You keep ownership of the scripts, recordings, and media you bring to Vocalis and of what you generate with it, subject to the rights of anyone else in that material. You give us permission to store and process your content only as needed to run the features you use.",
      "Only copy a voice you own or have documented permission to copy, and follow the consent steps in the app. Do not use Vocalis to impersonate anyone, mislead people about who is speaking, or break the law. A clone found impersonating someone may be deleted without refund, and accounts may be closed for misuse — see Responsible Use.",
    ],
  },
  {
    title: "AI output",
    body: [
      "AI-generated speech, text, and images can contain mistakes. Check anything important before you publish it, and label AI-generated voices where your audience might assume they are hearing a real recording. Export tools can add an AI-generated label for you.",
    ],
  },
  {
    title: "Availability",
    body: [
      "Vocalis depends on third-party AI and hosting providers. Features can be unavailable when a provider is down or out of quota; in that case the error message says so and your credits for the failed attempt are refunded. We do not promise the service will always be available or error-free.",
    ],
  },
  {
    title: "Ending your account",
    body: [
      `You can stop using Vocalis at any time and cancel Creator from the pricing page. To delete your account and its content, email ${LEGAL_CONTACT_EMAIL} from your sign-in address. Download anything you want to keep first — deleted content cannot be restored.`,
    ],
  },
  {
    title: "Changes and contact",
    body: [
      `If these terms change, the updated date at the top of this page changes with it, and the new terms apply from then on. Questions: ${LEGAL_CONTACT_EMAIL}.`,
    ],
  },
];
