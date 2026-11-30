// Bokbuzz som app i App Store og Google Play (Capacitor). I nettleseren er alt dette av.

import { Capacitor } from "@capacitor/core";

export const isNativeApp = (): boolean => Capacitor.isNativePlatform();
export const platform = (): string => Capacitor.getPlatform();

/** Tar bilde med telefonens eget kamera. Gir null hvis brukeren avbryter. */
export async function nativePhoto(): Promise<File | null> {
  const { Camera, CameraResultType, CameraSource } = await import("@capacitor/camera");
  try {
    const photo = await Camera.getPhoto({
      source: CameraSource.Camera,
      resultType: CameraResultType.Uri,
      quality: 82,
      width: 2400,
      correctOrientation: true,
      saveToGallery: false,
    });
    if (!photo.webPath) return null;
    const blob = await (await fetch(photo.webPath)).blob();
    const ext = photo.format === "png" ? "png" : "jpg";
    return new File([blob], `bilag-${stamp()}.${ext}`, { type: blob.type || `image/${ext === "jpg" ? "jpeg" : ext}` });
  } catch (e) {
    // Avbrutt av brukeren
    if (String(e).toLowerCase().includes("cancel")) return null;
    throw e;
  }
}

export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
