export type SkyMode = "full" | "detail";
export type ScaleMode = "linear" | "log";
/**
 * How epoch/event rings are drawn: "flat" always faces the camera (a
 * silhouette-style circle centred on Earth, so it never reads as a 3D grid
 * line), "plane" embeds the ring in the galactic plane (the original
 * behaviour), "off" hides rings entirely.
 */
export type RingsMode = "flat" | "plane" | "off";

export interface Region {
  id: string;
  name: string;
  type: "galaxy" | "globular" | "structure";
  distLy: number;
  distErrLy?: number;
  l: number;
  b: number;
  radiusLy: number;
  note?: string;
  source?: string;
}
