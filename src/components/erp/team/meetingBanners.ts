import boardroomBannerImg from "@/assets/images/meeting_banner_boardroom_1795403235755.jpg";
import studioBannerImg from "@/assets/images/meeting_banner_studio_1795403236498.jpg";
import atriumBannerImg from "@/assets/images/meeting_banner_atrium_1795403244523.jpg";

export const BANNER_PRESETS = [
  { id: "preset:boardroom", label: "Boardroom", src: boardroomBannerImg },
  { id: "preset:studio", label: "Studio", src: studioBannerImg },
  { id: "preset:atrium", label: "Atrium", src: atriumBannerImg },
] as const;

export function resolveMeetingBannerUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const preset = BANNER_PRESETS.find((p) => p.id === raw);
  if (preset) return preset.src;
  if (raw.startsWith("/api/media/") || raw.startsWith("/uploads/")) return raw;
  return null;
}
