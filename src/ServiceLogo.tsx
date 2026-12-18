import {
  si1password, siAirbnb, siAirtable, siAnthropic, siApple, siAsana, siAtlassian, siAuth0, siBattledotnet, siBinance, siBitbucket,
  siBitwarden, siBluesky, siBookingdotcom, siCashapp, siClaude, siClickup, siCloudflare, siCoinbase, siCpanel,
  siDatadog, siDigitalocean, siDiscord, siDocker, siDropbox, siEa, siEbay, siEpicgames, siEtsy, siEvernote, siFacebook,
  siFastly, siFigma, siFirebase, siGandi, siGithub, siGitlab, siGodaddy, siGrafana, siGumroad, siHetzner,
  siHomeassistant, siHubspot, siHuggingface, siInstagram, siIntuit, siJetbrains, siJira, siKickstarter, siKucoin,
  siLastpass, siLinear, siMailchimp, siMastodon, siMega, siMongodb, siNamecheap, siNetflix, siNetlify, siNextcloud,
  siNordvpn, siNotion, siNpm, siOkta, siOkx, siOvh, siPackagist, siPatreon, siPaypal, siPinterest, siPlaystation,
  siPorkbun, siProton, siProtonmail, siPypi, siQuickbooks, siReddit, siRevolut, siRiotgames, siRobinhood, siRoblox,
  siRubygems, siSentry, siShopify, siSignal, siSnapchat, siSpotify, siSquare, siSteam, siStripe, siSupabase, siSynology,
  siTelegram, siTiktok, siTrello, siTuta, siTwitch, siUber, siUbisoft, siUnity, siUnrealengine, siVenmo, siVercel,
  siVultr, siWhatsapp, siWise, siWordpress, siX, siZoho, siZoom,
  type SimpleIcon,
} from "simple-icons";
import type { ReactNode } from "react";
import type { Logo } from "./api";
import { Icon, type IconName } from "./icons";

const ICONS: SimpleIcon[] = [
  si1password, siAirbnb, siAirtable, siAnthropic, siApple, siAsana, siAtlassian, siAuth0, siBattledotnet, siBinance, siBitbucket,
  siBitwarden, siBluesky, siBookingdotcom, siCashapp, siClaude, siClickup, siCloudflare, siCoinbase, siCpanel,
  siDatadog, siDigitalocean, siDiscord, siDocker, siDropbox, siEa, siEbay, siEpicgames, siEtsy, siEvernote, siFacebook,
  siFastly, siFigma, siFirebase, siGandi, siGithub, siGitlab, siGodaddy, siGrafana, siGumroad, siHetzner,
  siHomeassistant, siHubspot, siHuggingface, siInstagram, siIntuit, siJetbrains, siJira, siKickstarter, siKucoin,
  siLastpass, siLinear, siMailchimp, siMastodon, siMega, siMongodb, siNamecheap, siNetflix, siNetlify, siNextcloud,
  siNordvpn, siNotion, siNpm, siOkta, siOkx, siOvh, siPackagist, siPatreon, siPaypal, siPinterest, siPlaystation,
  siPorkbun, siProton, siProtonmail, siPypi, siQuickbooks, siReddit, siRevolut, siRiotgames, siRobinhood, siRoblox,
  siRubygems, siSentry, siShopify, siSignal, siSnapchat, siSpotify, siSquare, siSteam, siStripe, siSupabase, siSynology,
  siTelegram, siTiktok, siTrello, siTuta, siTwitch, siUber, siUbisoft, siUnity, siUnrealengine, siVenmo, siVercel,
  siVultr, siWhatsapp, siWise, siWordpress, siX, siZoho, siZoom,
];

/** Letters and digits only, so "Proton Mail" and "protonmail" are the same. */
const normalize = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const BY_SLUG = new Map(ICONS.map((icon) => [icon.slug, icon]));
const BY_NAME = new Map(ICONS.flatMap((icon) => [icon.slug, normalize(icon.title)].map((key) => [key, icon] as const)));
const ALIASES: [string, SimpleIcon][] = [
  ["twitter", siX],
  ["appleid", siApple],
  ["blizzard", siBattledotnet],
  ["electronicarts", siEa],
  ["ovhcloud", siOvh],
  ["playstationnetwork", siPlaystation],
  ["psn", siPlaystation],
  ["tutanota", siTuta],
];
ALIASES.forEach(([name, icon]) => BY_NAME.set(name, icon));

const GOOGLE = new Set(["google", "gmail", "googleaccount", "googleworkspace", "youtube"]);
const MICROSOFT = new Set(["microsoft", "microsoftaccount", "outlook", "office365", "microsoft365", "azure", "hotmail"]);

/** Plain pictures for folders, and for accounts no logo fits. Saved as "icon-" and the name. */
const GLYPHS: [IconName, string][] = [
  ["folder", "Folder"],
  ["briefcase", "Work"],
  ["home", "Home"],
  ["user", "Personal"],
  ["bank", "Bank"],
  ["card", "Payments"],
  ["cart", "Shopping"],
  ["gamepad", "Games"],
  ["chat", "Chat"],
  ["mail", "Mail"],
  ["globe", "Web"],
  ["cloud", "Cloud"],
  ["code", "Code"],
  ["shield", "Security"],
  ["key", "Key"],
  ["lock", "Lock"],
  ["heart", "Heart"],
  ["star", "Star"],
];
const GLYPH_BY_NAME = new Map(GLYPHS.map(([icon]) => [`icon-${icon}`, icon]));

const SERVICES = [
  { name: "google", title: "Google" },
  { name: "microsoft", title: "Microsoft" },
  ...ICONS.map((icon) => ({ name: icon.slug, title: icon.title })),
].sort((a, b) => a.title.localeCompare(b.title));

/** Every logo that can be chosen by hand, by the name it is saved under. */
export const LOGO_CHOICES: { name: string; title: string }[] = [
  ...GLYPHS.map(([icon, title]) => ({ name: `icon-${icon}`, title })),
  ...SERVICES,
];

/**
 * Whole-name matches only: a wrong logo is worse than none, and "Square Enix"
 * is not Square. A trailing domain such as ".com" is ignored.
 */
function keysFor(service: string) {
  return [normalize(service), normalize(service.trim().replace(/\.(com|net|org|io|app|dev|co)$/i, ""))];
}

function brightness(hex: string) {
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000;
}

const google = (className: string) => (
  <span className={className} style={{ background: "#fff" }} aria-hidden="true">
    <svg viewBox="0 0 48 48">
      <path fill="#EA4335" d="M24 9.500c3.540 0 6.710 1.220 9.210 3.600l6.850-6.850C35.900 2.380 30.470 0 24 0 14.620 0 6.510 5.380 2.560 13.220l7.980 6.190C12.430 13.720 17.740 9.500 24 9.500z" />
      <path fill="#4285F4" d="M46.980 24.550c0-1.570-.15-3.090-.38-4.550H24v9.020h12.940c-.58 2.960-2.260 5.480-4.780 7.180l7.730 6c4.510-4.180 7.090-10.360 7.090-17.650z" />
      <path fill="#FBBC05" d="M10.530 28.590c-.48-1.450-.76-2.990-.76-4.590s.27-3.140.76-4.590l-7.980-6.190C.92 16.460 0 20.120 0 24c0 3.880.92 7.540 2.560 10.780l7.970-6.190z" />
      <path fill="#34A853" d="M24 48c6.480 0 11.930-2.130 15.890-5.810l-7.730-6c-2.150 1.450-4.920 2.300-8.160 2.300-6.260 0-11.570-4.220-13.470-9.910l-7.980 6.190C6.510 42.620 14.620 48 24 48z" />
    </svg>
  </span>
);

const microsoft = (className: string) => (
  <span className={className} style={{ background: "#fff" }} aria-hidden="true">
    <svg viewBox="0 0 23 23">
      <path fill="#F25022" d="M1 1h10v10H1z" />
      <path fill="#7FBA00" d="M12 1h10v10H12z" />
      <path fill="#00A4EF" d="M1 12h10v10H1z" />
      <path fill="#FFB900" d="M12 12h10v10H12z" />
    </svg>
  </span>
);

function brand(icon: SimpleIcon, className: string) {
  const level = brightness(icon.hex);
  // Near-black brands would vanish on this dark background.
  const background = level < 50 ? "#24222f" : `#${icon.hex}`;
  return (
    <span className={className} style={{ background, color: level > 170 ? "#14121d" : "#fff" }} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="currentColor">
        <path d={icon.path} />
      </svg>
    </span>
  );
}

/** The logo saved under a name, or null for a name this version does not have. */
function builtin(name: string, className: string) {
  if (name === "google") return google(className);
  if (name === "microsoft") return microsoft(className);
  const glyph = GLYPH_BY_NAME.get(name);
  if (glyph) {
    return (
      <span className={`${className} glyph`} aria-hidden="true">
        <Icon name={glyph} />
      </span>
    );
  }
  const icon = BY_SLUG.get(name);
  return icon ? brand(icon, className) : null;
}

/** Picked from the name, so a service keeps its color. */
const INITIAL_HUES = [255, 285, 325, 15, 40, 165, 195, 220];

/**
 * Logos are bundled and chosen by name, unless the user chose one. Nothing is
 * ever downloaded. `fallback` replaces the automatic logo, for things that have none.
 */
export function ServiceLogo(props: { service: string; logo?: Logo | null; size?: "small" | "large"; fallback?: ReactNode }) {
  const { service, logo } = props;
  const className = props.size ? `logo ${props.size}` : "logo";

  if (logo?.kind === "image") {
    return (
      <span className={`${className} picture`} aria-hidden="true">
        <img src={`data:image/png;base64,${logo.value}`} alt="" draggable={false} />
      </span>
    );
  }
  const chosen = logo?.kind === "builtin" ? builtin(logo.value, className) : null;
  if (chosen) return chosen;
  if (props.fallback !== undefined) return props.fallback;

  const keys = keysFor(service);
  if (keys.some((key) => GOOGLE.has(key))) return google(className);
  if (keys.some((key) => MICROSOFT.has(key))) return microsoft(className);
  const icon = keys.map((key) => BY_NAME.get(key)).find(Boolean);
  if (icon) return brand(icon, className);

  const initial = [...service.replace(/[^\p{L}\p{N}]/gu, "")][0]?.toUpperCase() ?? "?";
  const sum = [...normalize(service)].reduce((total, char) => total + (char.codePointAt(0) ?? 0), 0);
  const hue = INITIAL_HUES[sum % INITIAL_HUES.length];
  return (
    <span className={className} style={{ background: `hsl(${hue} 42% 34%)` }} aria-hidden="true">
      {initial}
    </span>
  );
}
