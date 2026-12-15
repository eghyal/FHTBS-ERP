import boardroomBannerWebp from "@/assets/images/meeting_banner_boardroom_1795403235755.webp";
import boardroomBannerWebp640 from "@/assets/images/meeting_banner_boardroom_1795403235755_640.webp";
import boardroomBannerJpg from "@/assets/images/meeting_banner_boardroom_1795403235755.jpg";

import studioBannerWebp from "@/assets/images/meeting_banner_studio_1795403236498.webp";
import studioBannerWebp640 from "@/assets/images/meeting_banner_studio_1795403236498_640.webp";
import studioBannerJpg from "@/assets/images/meeting_banner_studio_1795403236498.jpg";

import atriumBannerWebp from "@/assets/images/meeting_banner_atrium_1795403244523.webp";
import atriumBannerWebp640 from "@/assets/images/meeting_banner_atrium_1795403244523_640.webp";
import atriumBannerJpg from "@/assets/images/meeting_banner_atrium_1795403244523.jpg";

export const BANNER_PRESETS = [
  {
    id: "preset:boardroom",
    label: "Boardroom",
    src: boardroomBannerWebp,
    srcSetWebp: `${boardroomBannerWebp640} 640w, ${boardroomBannerWebp} 1280w`,
    fallbackSrc: boardroomBannerJpg,
  },
  {
    id: "preset:studio",
    label: "Studio",
    src: studioBannerWebp,
    srcSetWebp: `${studioBannerWebp640} 640w, ${studioBannerWebp} 1280w`,
    fallbackSrc: studioBannerJpg,
  },
  {
    id: "preset:atrium",
    label: "Atrium",
    src: atriumBannerWebp,
    srcSetWebp: `${atriumBannerWebp640} 640w, ${atriumBannerWebp} 1280w`,
    fallbackSrc: atriumBannerJpg,
  },
] as const;

export function resolveMeetingBannerUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const preset = BANNER_PRESETS.find((p) => p.id === raw);
  if (preset) return preset.src;
  if (raw.startsWith("/api/media/") || raw.startsWith("/uploads/")) return raw;
  return null;
}

export function resolveMeetingBannerSources(raw?: string | null): {
  src: string;
  srcSetWebp?: string;
  fallbackSrc: string;
} | null {
  if (!raw) return null;
  const preset = BANNER_PRESETS.find((p) => p.id === raw);
  if (preset) {
    return {
      src: preset.src,
      srcSetWebp: preset.srcSetWebp,
      fallbackSrc: preset.fallbackSrc,
    };
  }
  if (raw.startsWith("/api/media/") || raw.startsWith("/uploads/")) {
    return { src: raw, fallbackSrc: raw };
  }
  return null;
}
