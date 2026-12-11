import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(__dirname, "..", "assets");

const iconSvg = path.join(assetsDir, "icon.svg");
const fgSvg = path.join(assetsDir, "icon-foreground.svg");

async function main() {
  // 1. Standard icon (1024x1024)
  await sharp(iconSvg)
    .resize(1024, 1024)
    .png()
    .toFile(path.join(assetsDir, "icon-only.png"));

  // 2. Adaptive icon foreground (1024x1024 transparent)
  await sharp(fgSvg)
    .resize(1024, 1024)
    .png()
    .toFile(path.join(assetsDir, "icon-foreground.png"));

  // 3. Adaptive icon background (1024x1024 solid white)
  await sharp({
    create: {
      width: 1024,
      height: 1024,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .png()
    .toFile(path.join(assetsDir, "icon-background.png"));

  // Centered 512x512 logo buffer for splash screens
  const splashLogo = await sharp(fgSvg).resize(512, 512).png().toBuffer();

  // 4. Light splash (2732x2732)
  await sharp({
    create: {
      width: 2732,
      height: 2732,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite([{ input: splashLogo, gravity: "center" }])
    .png()
    .toFile(path.join(assetsDir, "splash.png"));

  // 5. Dark splash (2732x2732)
  await sharp({
    create: {
      width: 2732,
      height: 2732,
      channels: 4,
      background: { r: 11, g: 21, b: 36, alpha: 1 },
    },
  })
    .composite([{ input: splashLogo, gravity: "center" }])
    .png()
    .toFile(path.join(assetsDir, "splash-dark.png"));

  console.log("Generated Capacitor icon & splash PNG assets in", assetsDir);
}

main().catch((err) => {
  console.error("Failed to prepare assets:", err);
  process.exit(1);
});
