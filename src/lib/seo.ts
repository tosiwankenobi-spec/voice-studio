export const VOCALIS_SITE_URL = "https://vocalis.verolane.ca";
export const VOCALIS_BRAND = "Vocalis by Verolane";
export const VOCALIS_TITLE = "Vocalis by Verolane — AI Voice Studio";
export const VOCALIS_DESCRIPTION =
  "Vocalis by Verolane is an AI voice studio: directed voiceovers with emotion tags, dialogue, a multitrack timeline, batch audiobooks and narrated video — exact credit cost before you generate. Free trial, Creator CA$39/month + tax.";
export const VOCALIS_OG_IMAGE = `${VOCALIS_SITE_URL}/icon-512.png`;

export function vocalisCanonical(path = "/") {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return normalized === "/" ? `${VOCALIS_SITE_URL}/` : `${VOCALIS_SITE_URL}${normalized}`;
}

export const vocalisStructuredData = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: VOCALIS_BRAND,
  alternateName: "Vocalis",
  url: vocalisCanonical("/"),
  description: VOCALIS_DESCRIPTION,
  applicationCategory: "MultimediaApplication",
  operatingSystem: "Web",
  browserRequirements: "Requires JavaScript and a modern web browser.",
  image: VOCALIS_OG_IMAGE,
  publisher: {
    "@type": "Organization",
    name: "Verolane Digital Solutions",
    url: "https://verolane.ca/",
  },
  offers: {
    "@type": "Offer",
    price: "39.00",
    priceCurrency: "CAD",
    description: "Vocalis Creator monthly subscription; free trial available.",
  },
} as const;

type SeoOptions = {
  title?: string;
  description?: string;
  path?: string;
  structuredData?: boolean;
  /** Extra JSON-LD blocks (e.g. per-tool WebApplication + FAQ). */
  jsonLd?: unknown[];
};

export function publicSeoHead({
  title = VOCALIS_TITLE,
  description = VOCALIS_DESCRIPTION,
  path = "/",
  structuredData = false,
  jsonLd = [],
}: SeoOptions = {}) {
  const canonical = vocalisCanonical(path);
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { name: "robots", content: "index, follow" },
      { name: "application-name", content: VOCALIS_BRAND },
      { name: "author", content: "Verolane Digital Solutions" },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:url", content: canonical },
      { property: "og:site_name", content: VOCALIS_BRAND },
      { property: "og:locale", content: "en_CA" },
      { property: "og:image", content: VOCALIS_OG_IMAGE },
      { property: "og:image:alt", content: "Vocalis by Verolane app icon" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: VOCALIS_OG_IMAGE },
      { name: "twitter:image:alt", content: "Vocalis by Verolane app icon" },
    ],
    links: [{ rel: "canonical", href: canonical }],
    scripts: [
      ...(structuredData
        ? [{ type: "application/ld+json", children: JSON.stringify(vocalisStructuredData) }]
        : []),
      ...jsonLd.map((block) => ({
        type: "application/ld+json",
        children: JSON.stringify(block),
      })),
    ],
  };
}

export function privateSeoHead(title: string, description: string) {
  const brandedTitle = title.includes("Vocalis by Verolane")
    ? title
    : title.replace(/— Vocalis$/, "— Vocalis by Verolane");
  return {
    meta: [
      { title: brandedTitle },
      { name: "description", content: description },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: brandedTitle },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: VOCALIS_BRAND },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: brandedTitle },
      { name: "twitter:description", content: description },
    ],
  };
}
