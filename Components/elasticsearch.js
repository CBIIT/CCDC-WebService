/**
 * Client for elasticsearch
 */
const { Client } = require("@elastic/elasticsearch");
//const { Client } = require("@opensearch-project/opensearch");
const logger = require("./logger");
const config = require("../Config");

const esClient = new Client({
    node: config.elasticsearch.host,
    requestTimeout: config.elasticsearch.requestTimeout
});

/*
const esClient = new Client({
  node: config.elasticsearch.host,
  requestTimeout: config.elasticsearch.requestTimeout
});
*/

const testConnection = async () => {
    const info = await esClient.ping();
    return info;
};

exports.testConnection = testConnection;

const search = async (searchIndex, query) => {
    const result = await esClient.search({
        index: searchIndex,
        body: query && query._source !== undefined ? query : {...query, _source: {excludes: ["*_gs"]}}
    });
    return result.body.hits;
};

exports.search = search;

const searchWithAggregations = async (searchIndex, query) => {
  const result = await esClient.search({
      index: searchIndex,
      body: query && query._source !== undefined ? query : {...query, _source: {excludes: ["*_gs"]}}
  });
  return {hits: result.body.hits, aggs: result.body.aggregations};
};

exports.searchWithAggregations = searchWithAggregations;
// Global search keeps complete response metadata and pins concrete indices per request.
const assertComplete = (body) => {
  if (!body || !body._shards || body._shards.failed !== 0 || body.timed_out === true || body.terminated_early === true) {
    throw Object.assign(new Error("Search engine returned incomplete results."), {code: "INCOMPLETE_SEARCH", status: 503});
  }
  return body;
};

const createGlobalSearchEngine = (client = esClient) => ({
  resolveTargets: async (categories) => {
    const aliasResponse = await client.indices.getAlias({name: categories.map((item) => item.alias).join(",")});
    const aliases = aliasResponse.body;
    const targets = {};
    for (const category of categories) {
      const indices = Object.keys(aliases).filter((index) => aliases[index].aliases && aliases[index].aliases[category.alias]);
      if (indices.length !== 1) throw new Error(`Global search alias ${category.alias} must resolve to one index.`);
      const alias = aliases[indices[0]].aliases[category.alias];
      if (alias.filter || alias.routing || alias.search_routing) throw new Error("Global search requires unfiltered, unrouted aliases.");
      targets[category.type] = {index: indices[0]};
    }
    const settingsResponse = await client.indices.getSettings({
      index: Object.values(targets).map((target) => target.index).join(","),
      name: "index.max_result_window", include_defaults: true
    });
    for (const target of Object.values(targets)) {
      const settings = settingsResponse.body[target.index];
      const value = settings && ((settings.settings.index || {}).max_result_window ||
        (settings.defaults && settings.defaults.index || {}).max_result_window);
      const window = Number(value);
      if (!Number.isSafeInteger(window) || window < 1) throw new Error("Unable to determine search result window.");
      target.maxResultWindow = window;
    }
    return targets;
  },
  count: async (index, predicate) => {
    const response = await client.count({index, body: {query: predicate}});
    const body = assertComplete(response.body);
    if (!Number.isSafeInteger(body.count) || body.count < 0) throw new Error("Invalid search count.");
    return body.count;
  },
  search: async (index, query) => {
    const response = await client.search({index, body: query, allow_partial_search_results: false});
    const body = assertComplete(response.body);
    if (!body.hits || !Array.isArray(body.hits.hits) || !body.hits.total || body.hits.total.relation !== "eq") {
      throw Object.assign(new Error("Search engine did not return an exact total."), {code: "INCOMPLETE_SEARCH", status: 503});
    }
    return body;
  }
});

exports.createGlobalSearchEngine = createGlobalSearchEngine;
