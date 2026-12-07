const defaultCategories = require("./globalsearch.config");
const {buildPredicate, buildSearch} = require("./globalsearch.query");

const requestError = (message, code = "INVALID_SEARCH_REQUEST", status = 400) =>
  Object.assign(new Error(message), {code, status});

const validate = (body, countsOnly = false) => {
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.input !== "string") {
    throw requestError("input must be a string.");
  }
  if (body.input.length > 1000) throw requestError("input must not exceed 1000 characters.");
  const input = body.input.trim();
  const first = body.first === undefined ? 10 : body.first;
  const offset = body.offset === undefined ? 0 : body.offset;
  const category = body.category === undefined ? "all" : body.category;
  if (!countsOnly && (!Number.isSafeInteger(first) || first < 1 || first > 100 ||
    !Number.isSafeInteger(offset) || offset < 0 || offset > Number.MAX_SAFE_INTEGER - first ||
    !["all", "dataset", "resource", "about"].includes(category))) {
    throw requestError("first must be 1–100, offset a nonnegative safe integer, and category all, dataset, resource, or about.");
  }
  return {input, first, offset, category};
};

const createGlobalSearchService = ({engine, categories = defaultCategories}) => {
  const run = async (body, countsOnly = false) => {
    const {input, first, offset, category} = validate(body, countsOnly);
    const data = Object.fromEntries(categories.map((item) => [`${item.type}_count`, 0]));
    data.total_count = 0;
    if (!countsOnly) Object.assign(data, {category, first, offset, results: []});
    if (!input) return data;

    // Pin aliases once so a cutover cannot send counts and results to different indices.
    const targets = await engine.resolveTargets(categories);
    const predicates = categories.map((item) => buildPredicate(item, input));
    const counts = await Promise.all(categories.map((item, i) => engine.count(targets[item.type].index, predicates[i])));
    for (let i = 0; i < categories.length; i++) {
      data[`${categories[i].type}_count`] = counts[i];
      data.total_count += counts[i];
    }
    if (countsOnly) return data;

    let start = 0;
    const slices = [];
    for (let i = 0; i < categories.length; i++) {
      const item = categories[i];
      const count = counts[i];
      if (category === "all") {
        const from = Math.max(offset, start);
        const end = Math.min(offset + first, start + count);
        if (end > from) slices.push({i, offset: from - start, size: end - from});
      } else if (category === item.type && offset < count) {
        slices.push({i, offset, size: Math.min(first, count - offset)});
      }
      start += count;
    }
    // Validate all slices before starting any hit retrieval.
    for (const slice of slices) {
      const item = categories[slice.i];
      if (slice.offset + slice.size > targets[item.type].maxResultWindow) {
        throw requestError(`Requested ${item.type} page exceeds its result window.`, "SEARCH_PAGE_OUT_OF_RANGE", 422);
      }
    }
    const pages = await Promise.all(slices.map(async (slice) => {
      const item = categories[slice.i];
      const result = await engine.search(targets[item.type].index,
        buildSearch(item, predicates[slice.i], slice.offset, slice.size));
      return result.hits.hits.map(item.mapHit);
    }));
    data.results = pages.flat();
    return data;
  };
  return {search: (body) => run(body), count: (body) => run(body, true)};
};

module.exports = {createGlobalSearchService, validate};
