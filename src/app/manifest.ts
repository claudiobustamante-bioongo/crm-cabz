import type { MetadataRoute } from "next";

/** Instalable como app (PWA): Chrome/Edge → «Instalar», iPhone → Compartir › «Agregar a inicio». */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Enso · CRM CABZ",
    short_name: "Enso",
    description: "Finanzas, gastos, Akela y proyecciones",
    start_url: "/gastos",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#FBFAF7",
    theme_color: "#1F3D2F",
    lang: "es-MX",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Registrar gasto", url: "/gastos", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
      { name: "Akela", url: "/akela", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
