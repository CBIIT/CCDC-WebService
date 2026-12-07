/* Run explicitly: CCDC_TEST_ES_URL=http://127.0.0.1:19235 node test/globalSearch.integration.js
 * Uses only uniquely named fixture indices; never changes application aliases.
 * The sibling CCDC-ETL checkout supplies the production mappings and projections.
 */
const assert = require("node:assert/strict");
const path = require("node:path");
const {once} = require("node:events");
const express = require("express");
const {Client} = require("@elastic/elasticsearch");
const {createGlobalSearchEngine} = require("../Components/elasticsearch");
const {createGlobalSearchService} = require("../Services/globalsearch.service");
const {createControllers} = require("../Controllers/globalsearch.controllers");
const categories = require("../Services/globalsearch.config");
const etlRoot = process.env.CCDC_TEST_ETL_DIR || path.resolve(__dirname, "../../CCDC-ETL");
const mappings = require(path.join(etlRoot, "etl/buildIndex/indices.config"));
const {DATASET_SEARCH_FIELDS, RESOURCE_SEARCH_FIELDS, projectDataset, projectResource} =
  require(path.join(etlRoot, "etl/load/globalSearchProjection"));

async function main() {
  assert(process.env.CCDC_TEST_ES_URL, "Set CCDC_TEST_ES_URL to an isolated Elasticsearch 7 test instance.");
  const client = new Client({node: process.env.CCDC_TEST_ES_URL});
  const prefix = `ccdc-gs-fixture-${Date.now()}-${process.pid}`;
  const indices = [];
  let server;
  try {
    const definitions = [mappings.datasetsIndexConfig, mappings.dataresourcesIndexConfig, mappings.documentsIndexConfig];
    const fixtureCategories = categories.map((category) => ({...category, alias: `${prefix}-${category.type}`}));
    for (let i = 0; i < fixtureCategories.length; i++) {
      const index = `${fixtureCategories[i].alias}-v1`;
      await client.indices.create({index, body: {
        ...definitions[i], settings: {...definitions[i].settings, number_of_replicas: 0},
        aliases: {[fixtureCategories[i].alias]: {}}
      }});
      indices.push(index);
    }
    for (const [i, fields] of [[0, DATASET_SEARCH_FIELDS], [1, RESOURCE_SEARCH_FIELDS]]) {
      assert.deepEqual([...categories[i].searchFields].sort(), [...fields].sort(), "ETL and BE field contract diverged");
      for (const field of fields) assert.equal(definitions[i].mappings.properties[field].type, "text");
    }

    const resources = Array.from({length: 4}, (_, i) => ({
      data_resource_id: `r${i}`, resource_name: `Cancer resource ${i}`,
      description: "Pediatric cancer research", resource_type: "Repository",
      data_content_type: "Clinical", resource_uri: "https://example.org",
      datasets_total: 3, data_update_date: "2026-11-16"
    }));
    const datasets = Array.from({length: 12}, (_, i) => ({
      dataset_id: `DS-${String(i).padStart(2, "0")}`, dataset_name: `Cancer dataset ${String(i).padStart(2, "0")}`,
      data_resource_id: "r0", data_resource_name: "r0", desc: "Cancer clinical cohort",
      case_id: 376, case_sex: [{k: "Female", n: "Female", v: 169}],
      case_age_at_diagnosis: [{k: "39-87 years", n: "39-87 years", v: -1}],
      case_disease_diagnosis: i === 0 ? [{k: "Basal cell carcinoma", n: "Basal cell carcinoma", s: ["BCC syndrome"], v: 376}] : [],
      case_tumor_site: [
        [{k: "Larynx", n: "Larynx", s: ["Head and Neck, Larynx"]}],
        [{k: "Head and Neck", n: "Head and Neck"}],
        [{k: "Head and"}, {k: "Neck"}],
        [{k: "Neck and head"}],
        [{k: "Head of and Neck"}]
      ][i] || [],
      additional: i === 0 ? [{attr_name: "Grant Name", attr_set: [{k: "Moonshot", v: -1}]}] : []
    }));
    const docs = [
      {uid: "home", title: "Cancer home", link: "/"},
      {uid: "about", title: "Cancer about", link: "/about"},
      {uid: "siteupdate", title: "Cancer updates", link: "/releasenotes"},
      {uid: "excluded", title: "Cancer excluded", link: "/not-in-about"}
    ].map((doc) => ({...doc, description: "Childhood cancer information", content: "More childhood cancer information and updates. B-cell lymphoma research."}));
    const bulk = [];
    for (const [index, records] of [
      [indices[0], datasets.map((doc) => ({...doc, ...projectDataset(doc, resources[0])}))],
      [indices[1], resources.map((doc) => ({...doc, ...projectResource(doc)}))],
      [indices[2], docs]
    ]) {
      for (const doc of records) bulk.push({index: {_index: index, _id: doc.dataset_id || doc.data_resource_id || doc.uid}}, doc);
    }
    const inserted = await client.bulk({body: bulk, refresh: "wait_for"});
    assert.equal(inserted.body.errors, false);
    const calls = [];
    const realEngine = createGlobalSearchEngine(client);
    const engine = {...realEngine, search: async (...args) => { calls.push(args[0]); return realEngine.search(...args); }};
    const service = createGlobalSearchService({engine, categories: fixtureCategories});
    const handlers = createControllers({service});
    const app = express();
    app.use(express.json());
    app.post("/service/globalsearch", handlers.search);
    app.post("/service/globalsearch/count", handlers.count);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = async (route, body, status = 200) => {
      const response = await fetch(`${base}${route}`, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
      const result = await response.json();
      assert.equal(response.status, status, JSON.stringify(result));
      return result.data || result;
    };
    const search = (body, status) => post("/service/globalsearch", body, status);
    const counts = await post("/service/globalsearch/count", {input: "cancer"});
    assert.deepEqual(counts, {dataset_count: 12, resource_count: 4, about_count: 3, total_count: 19});
    assert.equal(calls.length, 0, "counts-only must not fetch hits");
    const boundary = await search({input: "cancer", first: 10, offset: 10});
    assert.deepEqual(boundary.results.map((result) => result.type), ["dataset", "dataset", "resource", "resource", "resource", "resource", "about", "about", "about"]);
    assert.equal(boundary.results[0].case_id, 376);
    const all = [];
    for (let offset = 0; offset < 19; offset += 5) all.push(...(await search({input: "cancer", first: 5, offset})).results);
    assert.equal(new Set(all.map((result) => `${result.type}:${result.id}`)).size, 19);
    assert.equal(all.length, 19);
    assert(all.every((result) => Object.keys(result).every((key) => !key.endsWith("_gs"))));
    for (const input of ["basal cell carcinoma", "moonshot", "39-87", "DS-00", "larynx"]) {
      const result = await search({input, category: "dataset"});
      assert(result.results.some((hit) => hit.id === "DS-00"), `No fixture match for ${input}`);
    }
    for (const input of ["basal cell carc", "BCC syndrome", "syndrome BCC"]) {
      assert.equal((await search({input, category: "dataset"})).dataset_count, 0, "partial words and synonym-only terms must not match");
    }
    const literal = await search({input: "head and neck", category: "dataset"});
    assert.deepEqual(literal.results.map((hit) => hit.id), ["DS-01"], "only the original contiguous phrase may match, not synonyms, split values or reordered/gapped words");
    assert.equal(literal.dataset_count, 1);
    const literalCounts = await post("/service/globalsearch/count", {input: "head and neck"});
    assert.equal(literalCounts.dataset_count, literal.dataset_count);
    const original = (await client.get({index: indices[0], id: "DS-00"})).body._source;
    assert.deepEqual(original.case_tumor_site[0].s, ["Head and Neck, Larynx"], "legacy synonym source must remain unchanged");
    assert.equal((await search({input: "Cancer resource 0", category: "dataset"})).dataset_count, 12, "provider full name must be projected");
    calls.length = 0;
    const about = await search({input: "cancer", category: "about"});
    assert.equal(calls.length, 1);
    assert.equal(calls[0], indices[2]);
    assert(about.results.every((result) => result.page && result.text.length));
    for (const [input, expected] of [
      ["childhood cancer", 3],
      ["cancer childhood", 0],
      ["childhood information", 0],
      ["home childhood", 0],
      ["B-cell lymphoma", 3],
      ["b-CELL LYMPHOMA", 3],
      ["lymphoma B-cell", 0],
      ["B-cell research", 0]
    ]) {
      const result = await search({input, category: "about"});
      const matchingCounts = await post("/service/globalsearch/count", {input});
      assert.equal(result.about_count, expected, `Unexpected whole-phrase About count for ${input}`);
      assert.equal(result.results.length, expected);
      assert.equal(matchingCounts.about_count, expected, "count and search must use the same phrase");
    }
    assert.equal((await search({input: "   "})).total_count, 0);
    assert.equal((await search({input: "!!"})).total_count, 0);
    assert.equal((await search({input: "cancer", offset: 100})).results.length, 0);
    await search({input: "cancer", first: -1}, 400);
    await search({input: {}, category: "all"}, 400);
    await client.indices.putSettings({index: indices[1], body: {index: {max_result_window: 3}}});
    await search({input: "cancer", first: 4, offset: 12}, 422);
    assert.equal((await search({input: "cancer", first: 3, offset: 16})).results.length, 3, "global offsets must not inherit another category's window");
    process.stdout.write("PASS: ETL/BE contract, real mappings and analyzers, original-value phrase/provider search, synonym-only and partial-word rejection, whole-input About phrases with wrong-order/separated-word rejection, HTTP counts/cards, category boundaries, local windows and validation.\n");
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    for (const index of indices) await client.indices.delete({index}, {ignore: [404]});
    await client.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
