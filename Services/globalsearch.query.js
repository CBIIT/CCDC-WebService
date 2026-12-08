// These predicates are shared by count and hit retrieval.
const buildPredicate = (category, input) => {
  if (!input.trim()) return {match_none: {}};
  if (category.type === "about") {
    return {bool: {
      filter: [{terms: {link: ["/", "/about", "/glossary", "/releasenotes"]}}],
      // Match the index's whitespace token positions, including hyphenated
      // words. Lowercase the complete input as the index's token filter does.
      must: [{multi_match: {
        query: input.trim().toLowerCase(), fields: ["title", "description", "content"],
        type: "phrase", analyzer: "whitespace", slop: 0
      }}]
    }};
  }
  return {bool: {
    should: category.searchFields.map((field) => ({match_phrase: {
      [field]: {query: input.trim(), analyzer: "standard", slop: 0}
    }})),
    minimum_should_match: 1
  }};
};

const buildSearch = (category, predicate, offset, size) => ({
  query: predicate,
  from: offset,
  size,
  track_total_hits: true,
  sort: category.sort,
  _source: category.sourceFields,
  ...(category.type === "about" ? {highlight: {
    pre_tags: ["<b>"], post_tags: ["</b>"],
    fields: {title: {}, description: {}, content: {fragment_size: 300, number_of_fragments: 3}}
  }} : {})
});

module.exports = {buildPredicate, buildSearch};
