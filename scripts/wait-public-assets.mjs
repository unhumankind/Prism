// Waits until every address that a package's runtime manifest names answers: node scripts/wait-public-assets.mjs <manifest.json>
// A Release's assets can answer 404 for a short time after it becomes public.
import { readFile } from "node:fs/promises";

const manifest = JSON.parse(await readFile(process.argv[2], "utf8"));
const urls = [
  ...Object.values(manifest.bundles).map(bundle => bundle.url),
  ...manifest.model.files.map(file => file.url || `${manifest.modelMirror}/model-${file.path.split("/").join("-")}`)
];
for (const url of urls) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { method: "HEAD", redirect: "follow" });
    if (response.ok) break;
    if (attempt === 30) throw new Error(`${url} still answers HTTP ${response.status}.`);
    await new Promise(resolve => setTimeout(resolve, 10_000));
  }
}
console.log(`${urls.length} public assets answer.`);
