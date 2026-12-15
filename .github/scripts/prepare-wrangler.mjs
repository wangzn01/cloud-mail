import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error("Missing required environment variable: " + name);
  }
  return value;
}

function parseArray(name) {
  let value;
  try {
    value = JSON.parse(required(name));
  } catch {
    throw new Error(name + " must be a JSON array.");
  }
  if (!Array.isArray(value) || value.length === 0 || value.some((item) => typeof item !== "string" || !item.trim())) {
    throw new Error(name + " must be a non-empty JSON array of strings.");
  }
  return [...new Set(value.map((item) => item.trim()))];
}

function removeSection(source, sectionName) {
  const output = [];
  let skipping = false;
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^\[{1,2}[^\]]+\]{1,2}$/.test(trimmed)) {
      skipping = trimmed === sectionName;
      if (skipping) continue;
    }
    if (!skipping) output.push(line);
  }
  return output.join("\n");
}

const domains = parseArray("DOMAIN");
const customDomains = parseArray("CUSTOM_DOMAINS");
const hostnamePattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
if (domains.some((domain) => !hostnamePattern.test(domain))) {
  throw new Error("DOMAIN contains an invalid email domain.");
}
if (customDomains.some((domain) => !hostnamePattern.test(domain))) {
  throw new Error("CUSTOM_DOMAINS contains an invalid hostname.");
}

const templatePath = path.resolve("wrangler-action.toml");
const outputPath = path.resolve("wrangler-deploy.toml");
let config = await readFile(templatePath, "utf8");
const admin = required("ADMIN");
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(admin)) {
  throw new Error("ADMIN must be a valid email address.");
}

config = config.replaceAll("${NAME}", "cloud-mail");
if (!/^[ \t]*workers_dev[ \t]*=/m.test(config)) {
  config = config.replace(/^(name[ \t]*=.*)$/m, "$1\nworkers_dev = true");
}
if (!/^[ \t]*preview_urls[ \t]*=/m.test(config)) {
  config = config.replace(/^(name[ \t]*=.*)$/m, "$1\npreview_urls = true");
}
config = config.replaceAll("${D1_DATABASE_ID}", required("D1_DATABASE_ID"));
config = config.replaceAll("${KV_NAMESPACE_ID}", required("KV_NAMESPACE_ID"));
config = config.replace('"${DOMAIN}"', JSON.stringify(domains));
config = config.replaceAll("${ADMIN}", admin);
config = config.replaceAll("${AI_MODEL}", process.env.AI_MODEL?.trim() || "@cf/meta/llama-3.1-8b-instruct-fast");
config = config.replace(/^[ \t]*database_name[ \t]*=.*$/m, 'database_name = "mail-base"');

const projectLink = process.env.PROJECT_LINK?.trim();
if (projectLink) {
  config = config.replace(/^[ \t]*project_link[ \t]*=.*$/m, "project_link = " + JSON.stringify(projectLink));
} else {
  config = config.replace(/^[ \t]*project_link[ \t]*=.*\r?\n/gm, "");
}

const bucket = process.env.R2_BUCKET_NAME?.trim();
if (bucket) {
  config = config.replaceAll("${R2_BUCKET_NAME}", bucket);
} else {
  config = removeSection(config, "[[r2_buckets]]");
}

// Keep the deployed admin login secret. Wrangler preserves secrets on deploy;
// keep_vars also preserves existing dashboard variables omitted from this file.
config = config.replace(/^[ \t]*(?:jwt_secret|password)[ \t]*=.*\r?\n/gm, "");
config = config.replace(
  /^[ \t]*analysis_cache[ \t]*=.*$/m,
  "analysis_cache = " + (process.env.ANALYSIS_CACHE?.trim().toLowerCase() === "true" ? "true" : "false"),
);
if (!/^[ \t]*keep_vars[ \t]*=/m.test(config)) {
  config = config.replace(/^(compatibility_date\s*=.*)$/m, "$1\nkeep_vars = true");
}

const routes = customDomains
  .map((hostname) => "\n[[routes]]\npattern = " + JSON.stringify(hostname) + "\ncustom_domain = true\n")
  .join("");
config = config.trimEnd() + "\n" + routes;

if (/\$\{[A-Z0-9_]+\}/.test(config)) {
  throw new Error("Unresolved configuration placeholder remains in the Wrangler file.");
}

await writeFile(outputPath, config, "utf8");
console.log("Prepared Wrangler config for " + customDomains.length + " custom domain(s).");
