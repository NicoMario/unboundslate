// Renders public/logo.svg to the 1024px PNG that `tauri icon` turns into all app icons.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

const svg = readFileSync(new URL("../public/logo.svg", import.meta.url));
const png = new Resvg(svg, { fitTo: { mode: "width", value: 1024 } }).render().asPng();
mkdirSync(new URL("../src-tauri/icons/", import.meta.url), { recursive: true });
writeFileSync(new URL("../src-tauri/icons/source-1024.png", import.meta.url), png);
console.log("wrote src-tauri/icons/source-1024.png");
