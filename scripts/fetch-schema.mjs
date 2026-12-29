#!/usr/bin/env node
/**
 * Refreshes `schema/paycadoo-v2.yaml` from a live endpoint. The document is
 * public, so no API key is needed.
 *
 * The schema is committed, so this is run deliberately and its diff reviewed:
 * the tests then say which operations and error codes the client is missing.
 *
 *   PAYCADOO_ENDPOINT=https://api.paycadoo.com node scripts/fetch-schema.mjs
 */
import { writeFileSync } from "node:fs";
import { parse } from "yaml";

const endpoint = process.env.PAYCADOO_ENDPOINT || "https://api.paycadoo.com";
const output = process.argv[2] ?? "schema/paycadoo-v2.yaml";
const url = new URL("/v2/openapi", endpoint).toString();

const fail = (reason) => {
  console.error(`${url}: ${reason}; ${output} left as it was`);
  process.exit(1);
};

/** A proxy's page may come with a `200` too, so the content decides. */
const isApiDocument = (text) => {
  try {
    const document = parse(text);
    return (
      String(document?.openapi).startsWith("3.") &&
      Object.keys(document.paths ?? {}).some((path) => path.startsWith("/v2/"))
    );
  } catch {
    return false;
  }
};

const response = await fetch(url);
if (!response.ok) fail(`HTTP ${response.status} ${response.statusText}`);

const text = await response.text();
if (!isApiDocument(text)) fail("not an OpenAPI document of /v2");

writeFileSync(output, text);
console.log(`Wrote ${output} from ${url}`);
