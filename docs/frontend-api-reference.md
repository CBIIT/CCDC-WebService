# Catalog frontend endpoints — draft API reference

Reviewed December 6, 2026 against the local CCDC-WebService and CCDC-WebPortal checkouts.

**Status:** These endpoints support the catalog frontend. They have not been formally designated as public APIs. This reference describes the current implementation for evaluation and possible programmatic use; it does not establish a versioned contract, compatibility policy, or service commitment.

The review includes existing uncommitted changes, including global search. Backend HEAD was `f09470d`; frontend HEAD was `0859bff`. Routes, examples, and limits were checked against source, not a running deployment. Confirm the target environment and deployed revision before using these examples externally.

## Connection and response conventions

Set `CATALOG_ORIGIN` to the backend origin or gateway base URL that exposes `/service`. The frontend uses `REACT_APP_API_URL` when configured and otherwise requests the same origin. Do not append `/service` to this variable.

```bash
export CATALOG_ORIGIN='https://<catalog-api-host>'
curl -sS "$CATALOG_ORIGIN/service/dataresources/landing"
```

POST requests below use JSON with `Content-Type: application/json`. Although several operations use POST, all 23 mounted service routes described here retrieve information or generate downloads.

No authentication middleware is attached to these mounted routes in the reviewed application. Its CORS middleware sets `Access-Control-Allow-Origin: *`. These facts describe application code; gateway restrictions and actual external reachability were not verified. The separate user router contains login/JWT logic but is **not mounted** by this application configuration.

Most successful JSON responses have this envelope:

```json
{"status":"success","data":{}}
```

`data` can be an object, array, or number. Glossary operations instead use `definitions`, `terms`, or `letters`. File and CSV responses are binary/text downloads without the JSON envelope. Highlight snippets can contain `<b>` tags.

Sources: [application routing and middleware](../Config/express.js), [unmounted user router](../Routes/user.routes.js), [frontend API wrappers](../../CCDC-WebPortal/src/api/).

## Endpoint inventory

All paths below include the `/service` prefix. `{id}` is a catalog identifier obtained from a listing or search result; URL-encode identifiers when constructing paths.

### Datasets

| Method | Path | Purpose / successful `data` |
| --- | --- | --- |
| POST | `/service/datasets/search` | Search catalog metadata; `{pageInfo, sort, result, aggs}`. |
| POST | `/service/datasets/export` | Export matching metadata as CSV; first 5,000 matches. |
| GET | `/service/datasets/filters` | Facet groups with `{name, count}` entries; resource entries also include `label`. |
| GET | `/service/datasets/advancedFilters` | Group names mapped to arrays of display/filter-option values. |
| GET | `/service/datasets/count` | Dataset count as a number. |
| GET | `/service/datasets/{id}` | One dataset metadata object. |

### Participating resources

| Method | Path | Purpose / successful `data` |
| --- | --- | --- |
| GET | `/service/dataresources/landing` | Alphabetical summaries: `{data_resource_id, resource_name, description}`. |
| GET | `/service/dataresources/all` | Resource metadata objects, sorted by resource ID; query limit 1,000. |
| GET | `/service/dataresources/filters` | `{searchFilters: {"Resource Type": [...], "Data Content Type": [...]}}`; entries have `name` and `count`. |
| POST | `/service/dataresources/search` | Filtered resource metadata; `{pageInfo, result}`. |
| GET | `/service/dataresources/{id}` | One resource metadata object. |
| GET | `/service/dataresources/{id}/datasets` | Dataset metadata objects for a resource, sorted by dataset ID; up to 1,000. |

### Global and documentation search

| Method | Path | Purpose / successful `data` |
| --- | --- | --- |
| POST | `/service/globalsearch` | Search across datasets, resources, and About content; counts and paged result cards. |
| POST | `/service/globalsearch/count` | Counts only for all three categories. |
| POST | `/service/documents/search` | Legacy documentation search; `{pageInfo, result}`. |

### Application content and files

| Method | Path | Input / successful result |
| --- | --- | --- |
| GET | `/service/application/version` | `data: {softwareVersion, siteDataUpdate}`. |
| GET | `/service/application/widgetupdate` | `data`: latest three changelog rows. |
| POST | `/service/application/releasenotes` | Optional `pageInfo` (defaults: page 1, size 20); `data`: release-note rows. |
| POST | `/service/application/glossaryTerms` | `{"termNames":["term"]}`; `definitions`: term-to-definition map. Omit names or use `[]` for all terms. |
| POST | `/service/application/glossaryTermsByFirstLetter` | `{"firstLetter":"A"}`; `terms: {"A": [{name, category, definition, reference}]}`. |
| GET | `/service/application/glossaryLetters` | `letters`: map of A–Z to booleans indicating available initials. |
| GET | `/service/files/submissiontemplate` | Submission-template XLSX attachment. |
| GET | `/service/files/userGuide` | Configured PDF attachment; target file is absent in this backend checkout. |

Sources: [route definitions](../Routes/), [file routes](../Config/express.js), [application controller](../Controllers/application.controllers.js), [application service](../Services/application.service.js).

## Dataset search and export

`POST /service/datasets/search` accepts:

```json
{
  "search_text": "neuroblastoma",
  "resources_filter": [],
  "pageInfo": {"page": 1, "pageSize": 10},
  "sort": {"k": "dataset_name.raw", "v": "asc"}
}
```

| Field | Type | Default / behavior |
| --- | --- | --- |
| `search_text` | string | `""`; trimmed. Empty text browses datasets. |
| `resources_filter` | string[] | `[]`; resource IDs, not resource display names. Any selected resource may match. |
| `pageInfo.page` | integer | 1; one-based. Invalid/nonpositive values reset to 1. |
| `pageInfo.pageSize` | integer | 10; invalid/nonpositive values reset to 10. No application maximum is enforced here. |
| `sort.k` | string | `data_resource_id`; also accepts `dataset_name.raw`, `primary_dataset_scope`, `case_id`, `sample_id`. Other keys reset to `data_resource_id`. |
| `sort.v` | string | `asc`; accepts `asc` or `desc`. |

Example request:

```bash
curl -sS "$CATALOG_ORIGIN/service/datasets/search" \
  -H 'Content-Type: application/json' \
  --data '{"search_text":"neuroblastoma","resources_filter":[],"pageInfo":{"page":1,"pageSize":10},"sort":{"k":"dataset_name.raw","v":"asc"}}'
```

Illustrative empty response (not a live result):

```json
{
  "status": "success",
  "data": {
    "pageInfo": {"page": 1, "pageSize": 10, "total": 0},
    "sort": {"k": "dataset_name.raw", "v": "asc", "name": "Dataset"},
    "result": [],
    "aggs": ""
  }
}
```

Each `result` entry wraps metadata in `content`; it may include `highlight` and `additionalHits`. Typical `content` fields include `dataset_id`, `dataset_name`, `desc`, `data_resource_id`, `primary_dataset_scope`, `case_id`, and `sample_id`, plus available clinical/sample attributes. Detail retrieval returns the metadata object directly in `data`, without the search wrapper. Fields vary with indexed records; this draft does not define a required schema for every metadata attribute.

`aggs` is a pipe-delimited list of resource IDs matching the text search before the selected resource filter, or `"all"` when there is no searchable text. If a requested page exceeds a nonempty result set, the controller retries the last page and returns that page number.

Legacy dataset search splits on spaces and discards tokens of two characters or fewer. Remaining terms must each match somewhere in searchable fields, potentially across different fields. If all tokens are discarded, the text adds no constraint. This differs from global search.

The current dataset search accepts resource IDs through `resources_filter`; it does not consume advanced facet fields from `/advancedFilters`.

`POST /service/datasets/export` accepts the same `search_text`, `resources_filter`, and `sort`. It ignores requested pagination and fetches the first **5,000** matches. The response is `text/csv`, attachment filename `export.csv`; it exports catalog metadata and counts, rather than underlying research files.

```bash
curl -sS "$CATALOG_ORIGIN/service/datasets/export" \
  -H 'Content-Type: application/json' \
  --data '{"search_text":"neuroblastoma","resources_filter":[]}' \
  --output catalog-results.csv
```

Sources: [dataset controller](../Controllers/dataset.controllers.js), [dataset service](../Services/dataset.service.js), [query generator](../Services/queryGenerator.js).

## Resource search

`POST /service/dataresources/search` accepts:

```json
{
  "facet_filters": {"resource_type": [], "data_content_type": []},
  "pageInfo": {"page": 1, "pageSize": 10}
}
```

Populate arrays with `name` values returned by `/service/dataresources/filters`. Values within a facet are alternatives; populated facets are combined. Omit `facet_filters` or send `{}` to browse resources. Results sort by `resource_name` ascending; there is no request sort option.

The response is `{"status":"success","data":{"pageInfo":{"page":1,"pageSize":10,"total":0},"result":[]}}` for an empty result. Nonempty `result` entries are resource metadata objects directly, without a `content` wrapper. Resource fields can include `data_resource_id`, `resource_name`, `description`, `resource_type`, `data_content_type`, and `resource_uri`.

Pagination is one-based, defaults to page 1 / size 10, resets invalid/nonpositive values, and retries the last page when a requested page exceeds a nonempty result set. No application page-size maximum is enforced here; engine result-window limits still apply.

`/landing` derives its summaries from `/all`, so it shares that query's 1,000-resource ceiling. `/dataresources/{id}/datasets` has a separate 1,000-dataset ceiling and no pagination parameters. For larger resource-specific dataset listings, use paginated dataset search with `resources_filter`.

Sources: [resource controller](../Controllers/dataresource.controllers.js), [resource service](../Services/dataresource.service.js), [query generator](../Services/queryGenerator.js).

## Global search

`POST /service/globalsearch` accepts:

```json
{"input":"neuroblastoma","first":10,"offset":0,"category":"all"}
```

| Field | Requirement |
| --- | --- |
| `input` | Required string, maximum 1,000 characters before trimming. Whitespace-only input returns empty results and zero counts. |
| `first` | Integer 1–100; defaults to 10. |
| `offset` | Nonnegative safe integer; defaults to 0. `offset + first` must remain a safe integer. |
| `category` | `all`, `dataset`, `resource`, or `about`; defaults to `all`. |

Illustrative empty response:

```json
{
  "status":"success",
  "data":{
    "dataset_count":0,"resource_count":0,"about_count":0,"total_count":0,
    "category":"all","first":10,"offset":0,"results":[]
  }
}
```

Each result has `type`, `id`, `title`, and `link`, plus selected category metadata when present. Dataset links are `/dataset/{id}`; resource links are `/resource/{id}`. About records also have `page` and a `text` array of snippets, with a description fallback. Links are frontend destinations, not API detail URLs.

All-category results are grouped Dataset → Resource → About, with name/title and stable ID/link sorting within each group. They are not ranked together by relevance. `offset` is zero-based across that combined sequence; with a selected category, it applies within that category. Counts always cover all categories, and `total_count` remains their sum even when a category is selected.

Dataset/resource matching uses an ordered phrase with a final-word prefix within a configured search field/value. Short inputs are retained. About search uses the full case-insensitive ordered phrase within title, description, or content, preserving whitespace word boundaries. Its corpus is home, About, glossary, and release notes. Very short About queries may return no matches because of the deployed index mapping.

`POST /service/globalsearch/count` accepts `{"input":"neuroblastoma"}` and returns only `dataset_count`, `resource_count`, `about_count`, and `total_count` under `data`, without retrieving result lists. Pagination/category fields are unnecessary for this operation.

Global search requires the corresponding indexed search projections. It is always routed in this checkout, but that does not establish deployment availability.

Sources: [global search controller](../Controllers/globalsearch.controllers.js), [validation/pagination](../Services/globalsearch.service.js), [matching](../Services/globalsearch.query.js), [result fields](../Services/globalsearch.config.js).

## Documentation and application content

`POST /service/documents/search` accepts `{"keyword":"cancer","pageInfo":{"page":1,"pageSize":10}}`. It returns `data.pageInfo` including `total` and `data.result` entries shaped as `{content, highlight}`. Results sort by `title.raw` ascending. Its legacy matching discards tokens of two characters or fewer; empty/short-only input becomes a match-all query. Unlike dataset/resource controllers, this controller does not normalize supplied page values.

Application release-note endpoints remain mounted, but the current frontend's application actions load widget/release-note content through a static Markdown source instead. Their existence should not be taken as proof that they reflect the frontend's current release notes. `/version` describes software and data-update metadata, not an API contract version.

Glossary responses deliberately differ from the usual envelope:

```json
{"status":"success","definitions":{"Example term":"Example definition"}}
```

`glossaryTermsByFirstLetter` requires exactly one character and returns HTTP 400 with `{"status":"error"}` on failure. `glossaryLetters` returns HTTP 500 with the same error body on failure.

Sources: [documentation search](../Controllers/document.controllers.js), [application implementation](../Services/application.service.js), [frontend application actions](../../CCDC-WebPortal/src/redux/actions/applicationActions.js), [Markdown source loader](../../CCDC-WebPortal/src/api/releaseNotesMarkdownApi.js).

## Limits and behavior to account for

- **Errors vary by endpoint.** Global search returns HTTP 400 / `INVALID_SEARCH_REQUEST`, 422 / `SEARCH_PAGE_OUT_OF_RANGE`, or 503 / `INCOMPLETE_SEARCH` or `GLOBAL_SEARCH_UNAVAILABLE`, with `{status:"error", code, message}`. A 422 applies to a requested category slice beyond its deployed engine result window. Legacy async handlers generally lack equivalent error handling; do not assume a JSON error envelope on failures.
- **Missing detail IDs do not explicitly return 404.** Dataset/resource services select the first hit; no hit produces `undefined`, so successful JSON serialization can omit `data` and leave `{"status":"success"}`.
- **Unknown GET paths can return HTML.** The application has a catch-all GET handler serving `Public/index.html`. Check content type and payload as well as HTTP status.
- **Legacy counts have engine constraints.** Legacy queries do not request `track_total_hits: true` and return the engine's total value without its relation. Large totals may be lower bounds under engine defaults. Legacy pagination is also subject to the deployed result window.
- **Downloads need deployment checks.** The user-guide route targets `Public/User Guide for CCDC v1.1.0.pdf`, absent in this checkout. The frontend has a separately bundled guide. Verify the deployed file before documenting this download as usable.

No rate-limit middleware, API-key requirement, or API version prefix is configured on these routes in the reviewed application. Infrastructure behavior was not inspected. Before selecting any endpoint for a formal public API, agree on its supported schema, validation/errors, pagination limits, deployment URL, and compatibility policy.

Sources: [Express fallback/error handling](../Config/express.js), [search engine wrappers](../Components/elasticsearch.js), [dataset service](../Services/dataset.service.js), [resource service](../Services/dataresource.service.js).
