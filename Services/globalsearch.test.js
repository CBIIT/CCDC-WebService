import {describe, test, expect, vi} from 'vitest';
import serviceModule from './globalsearch.service.js';
import categories from './globalsearch.config.js';
import queries from './globalsearch.query.js';

const {createGlobalSearchService} = serviceModule;
const fixture = (counts = [12, 4, 3], windows = [5000, 1000, 5000]) => {
  const targets = Object.fromEntries(categories.map((category, i) => [category.type, {
    index: `${category.type}-physical`, maxResultWindow: windows[i]
  }]));
  const engine = {
    resolveTargets: vi.fn(async () => targets),
    count: vi.fn(async (index) => counts[categories.findIndex((c) => `${c.type}-physical` === index)]),
    search: vi.fn(async (index, query) => ({hits: {hits: Array.from({length: query.size}, (_, i) => ({_source: {
      dataset_id: `ds${query.from + i}`, dataset_name: 'Dataset', data_resource_id: `r${query.from + i}`,
      resource_name: 'Resource', title: 'About', link: '/about', description: 'Fallback',
      secret: 'must not leak', dataset_name_gs: ['must not leak']
    }}))}}))
  };
  return {engine, service: createGlobalSearchService({engine})};
};

describe('global search coordinator', () => {
  test('fills All boundaries with exact category slices and typed cards', async () => {
    const {engine, service} = fixture();
    const result = await service.search({input: 'cancer', first: 10, offset: 10});
    expect(result).toMatchObject({dataset_count: 12, resource_count: 4, about_count: 3, total_count: 19});
    expect(result.results.map((r) => r.type)).toEqual(['dataset', 'dataset', 'resource', 'resource', 'resource', 'resource', 'about', 'about', 'about']);
    expect(engine.search.mock.calls.map(([index, query]) => [index, query.from, query.size])).toEqual([
      ['dataset-physical', 10, 2], ['resource-physical', 0, 4], ['about-physical', 0, 3]
    ]);
    expect(result.results.some((r) => r.secret || r.dataset_name_gs)).toBe(false);
    expect(result.results.at(-1).text).toEqual(['Fallback']);
    expect(engine.resolveTargets).toHaveBeenCalledTimes(1);
    for (const [index, query] of engine.search.mock.calls) {
      expect(engine.count).toHaveBeenCalledWith(index, query.query);
    }
  });

  test('fetches only the selected category, counts-only fetches no hits', async () => {
    const {engine, service} = fixture();
    await service.count({input: 'cancer'});
    expect(engine.search).not.toHaveBeenCalled();
    expect(engine.count).toHaveBeenCalledTimes(3);
    await service.search({input: 'cancer', category: 'resource', offset: 1, first: 2});
    expect(engine.search).toHaveBeenCalledTimes(1);
    expect(engine.search.mock.calls[0][0]).toBe('resource-physical');
    expect(engine.search.mock.calls[0][1]).toMatchObject({from: 1, size: 2});
  });

  test('does not cap global About offsets at the Resource window', async () => {
    const {engine, service} = fixture([5000, 1000, 3]);
    const result = await service.search({input: 'cancer', offset: 6000, first: 10});
    expect(result.results).toHaveLength(3);
    expect(engine.search.mock.calls[0][1]).toMatchObject({from: 0, size: 3});
  });

  test('rejects unsupported local slice before retrieving any hits', async () => {
    const {engine, service} = fixture([12, 1001, 3]);
    await expect(service.search({input: 'cancer', offset: 1009, first: 10})).rejects.toMatchObject({
      status: 422, code: 'SEARCH_PAGE_OUT_OF_RANGE'
    });
    expect(engine.search).not.toHaveBeenCalled();
  });

  test('handles zero categories, beyond-total offsets and whitespace without engine calls', async () => {
    const {engine, service} = fixture([0, 0, 1]);
    expect((await service.search({input: 'cancer'})).results.map((r) => r.type)).toEqual(['about']);
    engine.search.mockClear();
    expect((await service.search({input: 'cancer', offset: 1})).results).toEqual([]);
    expect(engine.search).not.toHaveBeenCalled();
    engine.resolveTargets.mockClear();
    expect(await service.count({input: '  '})).toEqual({dataset_count: 0, resource_count: 0, about_count: 0, total_count: 0});
    expect(engine.resolveTargets).not.toHaveBeenCalled();
  });

  test.each([{}, {input: 4}, {input: 'x', first: 0}, {input: 'x', first: 101},
    {input: 'x', first: '10'}, {input: 'x', offset: -1}, {input: 'x', offset: 0.5},
    {input: 'x', category: 'files'}, {input: 'x'.repeat(1001)}])('rejects invalid request %j', async (body) => {
    const {engine, service} = fixture();
    await expect(service.search(body)).rejects.toMatchObject({status: 400, code: 'INVALID_SEARCH_REQUEST'});
    expect(engine.resolveTargets).not.toHaveBeenCalled();
  });
});

describe('global matching contract', () => {
  test('uses complete entity phrases with no final-word prefix or independent-word clauses', () => {
    for (const category of categories.slice(0, 2)) {
      expect(queries.buildPredicate(category, '  head and neck  ')).toEqual({bool: {
        minimum_should_match: 1,
        should: category.searchFields.map((field) => ({match_phrase: {
          [field]: {query: 'head and neck', analyzer: 'standard', slop: 0}
        }}))
      }});
    }
  });

  test('searches About using one complete ordered phrase, not separate word clauses', () => {
    const about = queries.buildPredicate(categories[2], '  a cancer  ');
    expect(about.bool.must).toEqual([{multi_match: {
      query: 'a cancer', fields: ['title', 'description', 'content'],
      type: 'phrase', analyzer: 'whitespace', slop: 0
    }}]);
    expect(about.bool.filter).toEqual([{terms: {link: ['/', '/about', '/glossary', '/releasenotes']}}]);
    expect(queries.buildPredicate(categories[2], ' ')).toEqual({match_none: {}});
  });

  test('retains hyphenated About terms and normalizes the complete phrase for case-insensitive matching', () => {
    expect(queries.buildPredicate(categories[2], '  B-CELL Lymphoma  ').bool.must)
      .toEqual([{multi_match: {
        query: 'b-cell lymphoma', fields: ['title', 'description', 'content'],
        type: 'phrase', analyzer: 'whitespace', slop: 0
      }}]);
  });
});
